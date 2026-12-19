import type { CodebaseModel, DataAccess, Routine } from "../types.js";

/**
 * JPQL queries name entities, not tables ("FROM PetType"). When a SQL target
 * matches the class name of a JPA entity and not any known table name, point it
 * at the entity's table so shared-table analysis compares like with like.
 */
export function resolveEntityTables(model: CodebaseModel): void {
  const typeName = new Map(model.types.map((t) => [t.id, t.name.split(".").pop()!]));
  const tables = new Set<string>();
  const entityTable = new Map<string, string>(); // lower-case class name -> table
  for (const d of model.dataAccess) {
    if (d.kind !== "jpa-entity") continue;
    tables.add(d.target.toLowerCase());
    const cls = d.owner ? typeName.get(d.owner) : undefined;
    if (cls) entityTable.set(cls.toLowerCase(), d.target);
  }
  for (const d of model.dataAccess) {
    if (d.kind !== "sql") continue;
    const key = d.target.toLowerCase();
    if (tables.has(key)) continue;
    const table = entityTable.get(key);
    if (table) d.target = table;
  }
}

/** Looks a routine up by name. A call may name "pkg.proc" or "schema.pkg.proc": try the last part, then the others. */
export function routineFinder(routines: Routine[]): (name: string) => Routine | undefined {
  const byName = new Map<string, Routine>();
  for (const r of routines) byName.set(r.name.toLowerCase(), r);
  return (name) => {
    const parts = name.split(".").map((p) => p.toLowerCase());
    for (const p of [parts[parts.length - 1], ...parts.slice(0, -1).reverse()]) {
      const r = byName.get(p);
      if (r) return r;
    }
    return undefined;
  };
}

const lastPart = (name: string) => name.split(".").pop()!.toLowerCase();

/**
 * Connects Java to SQL files. A call to a stored procedure, and a query on a
 * view, are expanded into the tables they touch, so the boundary analysis sees
 * the real reads and writes. The derived accesses carry `via`, the name of the
 * procedure or view they came from. Plain "name(...);" statements inside
 * routines are kept as calls only when they name a routine that exists.
 */
export function resolveRoutines(model: CodebaseModel): void {
  const routines = model.routines ?? [];
  if (!routines.length) return;

  const byName = new Map<string, Routine>();
  for (const r of routines) byName.set(r.name.toLowerCase(), r);
  const find = routineFinder(routines);

  for (const r of routines) {
    const bare = (r.bareCalls ?? []).filter((c) => {
      const target = find(c);
      return target && target !== r;
    });
    r.calls = [...new Set([...r.calls, ...bare])];
    delete r.bareCalls;
  }

  /** Tables a routine reads and writes, including routines and views it uses. */
  const closure = (start: Routine) => {
    const reads = new Set<string>();
    const writes = new Set<string>();
    const seen = new Set<Routine>();
    const visit = (r: Routine) => {
      if (seen.has(r)) return;
      seen.add(r);
      for (const t of r.reads) {
        const view = byName.get(t.toLowerCase());
        if (view && view.kind === "view") visit(view);
        else reads.add(t);
      }
      for (const t of r.writes) writes.add(t);
      for (const c of r.calls) {
        const next = find(c);
        if (next) visit(next);
      }
    };
    visit(start);
    return { reads, writes };
  };

  const derived: DataAccess[] = [];
  const add = (from: DataAccess, via: string, table: string, operation: "read" | "write") => {
    derived.push({
      id: `${from.id}~${via}~${operation}~${table}`.toLowerCase(),
      kind: "sql",
      target: table,
      operation,
      via,
      owner: from.owner,
      ref: from.ref,
    });
  };
  for (const d of model.dataAccess) {
    if (d.via) continue;
    let r: Routine | undefined;
    if (d.kind === "stored-procedure") r = find(d.target);
    else if (d.kind === "sql") {
      const view = byName.get(lastPart(d.target));
      if (view?.kind === "view") r = view;
    }
    if (!r) continue;
    const { reads, writes } = closure(r);
    for (const t of [...reads].sort()) add(d, r.name, t, "read");
    for (const t of [...writes].sort()) add(d, r.name, t, "write");
  }
  model.dataAccess.push(...derived);
}
