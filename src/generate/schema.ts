import type { CodebaseModel, Routine, SchemaTable } from "../types.js";
import { routineFinder } from "../scan/resolve.js";
import { normalizeTable } from "./graph.js";
import { boundariesOf } from "./modules.js";

const cite = (r: { file: string; line: number }) => `${r.file}:${r.line}`;
const lower = (s: string) => s.toLowerCase();

function columnText(t: SchemaTable): string {
  return t.columns
    .map((c) => `${c.name} ${c.type}${c.primaryKey ? " PK" : c.nullable ? "" : " not null"}`.trim())
    .join(", ");
}

/** The schema found in SQL files: tables, keys, and what each routine reads and writes. */
export function renderSchema(model: CodebaseModel, tableName?: string): string {
  const tables = model.schemaTables ?? [];
  const routines = model.routines ?? [];
  if (!tables.length && !routines.length) {
    return [
      "No SQL schema or routines were found.",
      "",
      "The scan reads .sql, .ddl, .pks, .pkb, .plsql, .prc, .fnc and .trg files outside test folders. If the schema lives in a database only, export it with your database tools (for example pg_dump --schema-only, or db2look) into a .sql file in the project and scan again.",
    ].join("\n");
  }

  const wanted = tableName ? normalizeTable(tableName) : undefined;
  const shown = wanted ? tables.filter((t) => normalizeTable(t.name) === wanted) : tables;
  if (wanted && !shown.length) return `No table named "${tableName}" in the schema files.`;

  const find = routineFinder(routines);
  const boundaries = boundariesOf(model);
  const moduleOfTable = new Map<string, string>();
  for (const m of boundaries.modules) for (const t of m.tables) moduleOfTable.set(t, m.name);

  const kinds = (k: Routine["kind"]) => routines.filter((r) => r.kind === k).length;
  const out: string[] = [
    "# Database schema",
    "",
    `Read from SQL files: ${tables.length} tables, ${kinds("procedure")} procedures, ${kinds("function")} functions, ${kinds("trigger")} triggers, ${kinds("view")} views${kinds("package") ? `, ${kinds("package")} package bodies` : ""}. Parsed from the DDL text, not from a live database.`,
    "",
  ];

  const referencedBy = new Map<string, string[]>();
  for (const t of tables) {
    for (const fk of t.foreignKeys) {
      const key = normalizeTable(fk.refTable);
      referencedBy.set(key, [...(referencedBy.get(key) ?? []), `${lower(t.name)}(${fk.columns.map(lower).join(", ")})`]);
    }
  }
  const usedBy = (name: string) => {
    const key = normalizeTable(name);
    const mods = new Set<string>();
    for (const d of model.dataAccess) {
      if (normalizeTable(d.target) !== key || d.kind === "stored-procedure") continue;
      const owner = d.owner ? boundaries.moduleOfType.get(d.owner) : undefined;
      if (owner) mods.add(owner);
    }
    return [...mods].sort();
  };

  out.push("## Tables", "");
  for (const t of shown) {
    const key = normalizeTable(t.name);
    out.push(`### ${t.schema ? `${t.schema}.` : ""}${t.name}`, `- Defined at ${cite(t.ref)}`);
    if (t.columns.length) out.push(`- Columns: ${columnText(t)}`);
    if (t.primaryKey.length) out.push(`- Primary key: ${t.primaryKey.join(", ")}`);
    for (const fk of t.foreignKeys) {
      out.push(`- References \`${lower(fk.refTable)}\` through ${fk.columns.join(", ")}${fk.name ? ` (${fk.name})` : ""}`);
    }
    const inbound = referencedBy.get(key);
    if (inbound) out.push(`- Referenced by: ${inbound.join(", ")}`);
    for (const ix of t.indexes) out.push(`- ${ix.unique ? "Unique index" : "Index"} ${ix.name || "(unnamed)"} on ${ix.columns.join(", ")}`);
    const mods = usedBy(t.name);
    const owner = moduleOfTable.get(key);
    if (owner) out.push(`- Placed in module: ${owner}`);
    out.push(mods.length ? `- Used by code in: ${mods.join(", ")}` : "- Not used by any code in this scan");
    out.push("");
  }

  if (!wanted) {
    out.push("## Routines, views and triggers", "");
    if (!routines.length) out.push("None found.", "");
    for (const r of routines) {
      out.push(`### ${r.name} (${r.kind})`, `- Defined at ${cite(r.ref)}`);
      if (r.table) out.push(`- Fires on \`${lower(r.table)}\``);
      out.push(`- Reads: ${r.reads.length ? r.reads.map(lower).join(", ") : "none found"}`);
      if (r.kind !== "view") out.push(`- Writes: ${r.writes.length ? r.writes.map(lower).join(", ") : "none found"}`);
      const calls = r.calls.filter((c) => find(c));
      const external = r.calls.filter((c) => !find(c));
      if (calls.length) out.push(`- Calls: ${calls.join(", ")}`);
      if (external.length) out.push(`- Calls routines not found in the scan: ${external.join(", ")}`);
      if (r.dynamicSql) out.push("- Builds SQL at run time, so the reads and writes above may be incomplete");
      const callers = model.dataAccess.filter(
        (d) => !d.via && d.kind === "stored-procedure" && find(d.target) === r,
      );
      if (callers.length) out.push(`- Called from code: ${callers.map((d) => cite(d.ref)).join("; ")}`);
      out.push("");
    }

    const touched = new Set(model.dataAccess.map((d) => normalizeTable(d.target)));
    const unused = tables.filter((t) => !touched.has(normalizeTable(t.name)));
    out.push("## Tables the code never touches", "");
    if (unused.length) {
      out.push(
        "No entity, query or procedure in this scan reaches these tables. They may belong to another application, a batch job, or dead code. Check before assigning them to a service.",
        "",
        ...unused.map((t) => `- \`${lower(t.name)}\` (${cite(t.ref)})`),
        "",
      );
    } else out.push("None. Every table is reached by code or a routine.", "");

    if (boundaries.crossForeignKeys.length) {
      out.push("## Foreign keys across modules", "");
      for (const fk of boundaries.crossForeignKeys) {
        out.push(`- \`${lower(fk.table)}.${fk.columns.map(lower).join(", ")}\` -> \`${lower(fk.refTable)}\` (${fk.fromModule} -> ${fk.toModule})`);
      }
      out.push("");
    }
  }
  return out.join("\n");
}
