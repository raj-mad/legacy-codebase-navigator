import { MODEL_VERSION } from "./types.js";
import type {
  CodebaseModel,
  Component,
  DataAccess,
  Dependency,
  Endpoint,
  MessagingLink,
  Routine,
  SchemaTable,
  TypeNode,
} from "./types.js";

/** Collects findings from analyzers and assigns stable ids. */
export class ModelBuilder {
  components: Component[] = [];
  endpoints: Endpoint[] = [];
  dataAccess: DataAccess[] = [];
  messaging: MessagingLink[] = [];
  types: TypeNode[] = [];
  dependencies: Dependency[] = [];
  schemaTables: SchemaTable[] = [];
  routines: Routine[] = [];
  /** Functions seen so far, by name, so a route registered in one file can find its handler in another. */
  functions: { name: string; owner?: string; file: string }[] = [];
  /** Endpoints declared by an attribute on their handler, by handler name. A scope or mount elsewhere can add a prefix. */
  attributeEndpoints: Endpoint[] = [];
  /** Work that needs every file to have been read first. Runs once, at the start of build. */
  deferred: (() => void)[] = [];
  private depKeys = new Set<string>();
  private counter = 0;

  id(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
  }

  /** Records a dependency once per (from, to, kind). */
  dependency(d: Dependency): void {
    if (!d.from || !d.to) return;
    const key = `${d.from}|${d.to}|${d.kind}`;
    if (this.depKeys.has(key)) return;
    this.depKeys.add(key);
    this.dependencies.push(d);
  }

  /** Adds a table. A table defined again (another dialect or a later migration) is merged into the first. */
  schemaTable(t: Omit<SchemaTable, "id">): SchemaTable {
    const key = t.name.toLowerCase();
    let found = this.schemaTables.find((x) => x.name.toLowerCase() === key);
    if (!found) {
      found = { ...t, id: this.id("table") };
      this.schemaTables.push(found);
      return found;
    }
    for (const c of t.columns) if (!found.columns.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) found.columns.push(c);
    if (!found.primaryKey.length) found.primaryKey = t.primaryKey;
    for (const fk of t.foreignKeys) this.foreignKey(found, fk);
    for (const ix of t.indexes) this.index(found, ix);
    return found;
  }

  /** One index per set of columns, however each dialect names it. */
  index(table: SchemaTable, ix: SchemaTable["indexes"][number]): void {
    const cols = (i: typeof ix) => i.columns.map((c) => c.toLowerCase()).join();
    const same = table.indexes.find((x) => cols(x) === cols(ix));
    if (!same) table.indexes.push(ix);
    else {
      if (!same.name && ix.name) same.name = ix.name;
      same.unique = same.unique || ix.unique;
    }
  }

  foreignKey(table: SchemaTable, fk: SchemaTable["foreignKeys"][number]): void {
    const same = (a: typeof fk) =>
      a.refTable.toLowerCase() === fk.refTable.toLowerCase() &&
      a.columns.map((c) => c.toLowerCase()).join() === fk.columns.map((c) => c.toLowerCase()).join();
    if (!table.foreignKeys.some(same)) table.foreignKeys.push(fk);
  }

  /** Adds a routine. A routine defined again replaces the earlier one (CREATE OR REPLACE, per-dialect copies). */
  routine(r: Omit<Routine, "id">): void {
    const key = `${r.kind === "view" ? "view" : "routine"}:${r.name.toLowerCase()}`;
    const i = this.routines.findIndex((x) => `${x.kind === "view" ? "view" : "routine"}:${x.name.toLowerCase()}` === key);
    const next = { ...r, id: i >= 0 ? this.routines[i].id : this.id("routine") };
    if (i >= 0) this.routines[i] = next;
    else this.routines.push(next);
  }

  build(
    root: string,
    fileCount: number,
    languages: Record<string, number>,
  ): CodebaseModel {
    for (const run of this.deferred) run();
    this.deferred = [];
    return {
      modelVersion: MODEL_VERSION,
      root,
      scannedAt: new Date().toISOString(),
      fileCount,
      languages,
      components: this.components,
      endpoints: this.endpoints,
      dataAccess: this.dataAccess,
      messaging: this.messaging,
      types: this.types,
      dependencies: this.dependencies,
      schemaTables: this.schemaTables,
      routines: this.routines,
    };
  }
}
