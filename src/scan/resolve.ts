import type { CodebaseModel } from "../types.js";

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
