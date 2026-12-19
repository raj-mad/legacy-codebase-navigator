import type { Analyzer } from "../analyzer.js";
import { parseSql } from "./extract.js";

export const SQL_EXTENSIONS = [".sql", ".ddl", ".pks", ".pkb", ".plsql", ".prc", ".fnc", ".trg"];

/**
 * Reads DDL and stored routines from SQL files (Oracle, DB2, PostgreSQL,
 * MySQL and H2 scripts). It records tables with their keys, and for every
 * routine, view and trigger the tables it reads and writes.
 */
export const sqlAnalyzer: Analyzer = {
  language: "sql",
  extensions: SQL_EXTENSIONS,
  analyze(file, builder) {
    const parsed = parseSql(file.text);
    const refOf = (line: number) => ({ file: file.relPath, line });

    for (const t of parsed.tables) {
      builder.schemaTable({
        name: t.name,
        schema: t.schema,
        columns: t.columns,
        primaryKey: t.primaryKey,
        foreignKeys: t.foreignKeys,
        indexes: t.indexes,
        ref: refOf(t.line),
      });
    }
    const find = (name: string) =>
      builder.schemaTables.find((x) => x.name.toLowerCase() === name.toLowerCase());
    for (const a of parsed.alters) {
      const t = find(a.table);
      if (!t) continue;
      if (a.primaryKey?.length && !t.primaryKey.length) t.primaryKey = a.primaryKey;
      for (const fk of a.foreignKeys) builder.foreignKey(t, fk);
    }
    for (const ix of parsed.indexes) {
      const t = find(ix.table);
      if (t) builder.index(t, { name: ix.name, columns: ix.columns, unique: ix.unique });
    }
    for (const r of parsed.routines) {
      builder.routine({
        name: r.name,
        schema: r.schema,
        kind: r.kind,
        reads: r.reads,
        writes: r.writes,
        calls: r.calls,
        bareCalls: r.bareCalls,
        table: r.table,
        dynamicSql: r.dynamicSql,
        ref: refOf(r.line),
      });
    }
  },
};
