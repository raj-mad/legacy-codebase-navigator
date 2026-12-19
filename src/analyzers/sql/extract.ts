import type { Token } from "./tokenize.js";
import { tokenize } from "./tokenize.js";
import { routineKindOf, splitStatements, type Statement } from "./statements.js";

export interface ParsedColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  nullable: boolean;
}
export interface ParsedFk {
  name?: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}
export interface ParsedTable {
  name: string;
  schema?: string;
  columns: ParsedColumn[];
  primaryKey: string[];
  foreignKeys: ParsedFk[];
  indexes: { name: string; columns: string[]; unique: boolean }[];
  line: number;
}
export interface ParsedRoutine {
  name: string;
  schema?: string;
  kind: "procedure" | "function" | "trigger" | "view" | "package";
  reads: string[];
  writes: string[];
  calls: string[];
  bareCalls: string[];
  table?: string;
  dynamicSql: boolean;
  line: number;
}
export interface ParsedIndex {
  table: string;
  name: string;
  columns: string[];
  unique: boolean;
}
export interface ParsedAlter {
  table: string;
  primaryKey?: string[];
  foreignKeys: ParsedFk[];
}
export interface ParsedSql {
  tables: ParsedTable[];
  alters: ParsedAlter[];
  indexes: ParsedIndex[];
  routines: ParsedRoutine[];
}

const nameOf = (t: Token | undefined) => (t?.kind === "word" ? (t.raw ?? t.text) : t?.text ?? "");
const isName = (t: Token | undefined) => t?.kind === "word" || t?.kind === "ident";
const isSym = (t: Token | undefined, s: string) => t?.kind === "symbol" && t.text === s;
const isWord = (t: Token | undefined, w: string) => t?.kind === "word" && t.text === w;

/** Reads a possibly qualified name starting at i. */
function readName(tokens: Token[], i: number): { parts: string[]; next: number } | undefined {
  if (!isName(tokens[i])) return undefined;
  const parts = [nameOf(tokens[i])];
  let j = i + 1;
  while (isSym(tokens[j], ".") && isName(tokens[j + 1])) {
    parts.push(nameOf(tokens[j + 1]));
    j += 2;
  }
  return { parts, next: j };
}

/** Index of the token after the parenthesis that closes the "(" at i. */
function skipParens(tokens: Token[], i: number): number {
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    if (isSym(tokens[j], "(")) depth++;
    else if (isSym(tokens[j], ")")) {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return tokens.length;
}

/** Column names from "(a, b DESC, c(10))" starting at the "(" at i. */
function columnList(tokens: Token[], i: number): { cols: string[]; next: number; expression: boolean } {
  const cols: string[] = [];
  let expression = false;
  if (!isSym(tokens[i], "(")) return { cols, next: i, expression };
  const end = skipParens(tokens, i);
  let depth = 0;
  let expectName = true;
  for (let j = i; j < end; j++) {
    const t = tokens[j];
    if (isSym(t, "(")) {
      depth++;
      continue;
    }
    if (isSym(t, ")")) {
      depth--;
      continue;
    }
    if (depth !== 1) continue;
    if (isSym(t, ",")) expectName = true;
    else if (expectName && isName(t)) {
      expectName = false;
      // LOWER(name) is an expression, not a column. last_name(10) is a column with a prefix length.
      const open = tokens[j + 1];
      const isPrefix = isSym(open, "(") && tokens[j + 2]?.kind === "number" && isSym(tokens[j + 3], ")");
      if (isSym(open, "(") && !isPrefix) {
        expression = true;
        continue;
      }
      cols.push(nameOf(t));
    }
  }
  return { cols, next: end, expression };
}

/** Splits tokens inside a parenthesis into top-level comma separated items. */
function splitItems(tokens: Token[], open: number, close: number): Token[][] {
  const items: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  for (let j = open + 1; j < close - 1; j++) {
    const t = tokens[j];
    if (isSym(t, "(")) depth++;
    if (isSym(t, ")")) depth--;
    if (depth === 0 && isSym(t, ",")) {
      items.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length) items.push(cur);
  return items;
}

/** Parses "[CONSTRAINT n] PRIMARY KEY (..)" or "FOREIGN KEY (..) REFERENCES t (..)". */
function parseConstraint(item: Token[]): { pk?: string[]; fk?: ParsedFk } {
  let i = 0;
  let name: string | undefined;
  if (isWord(item[i], "CONSTRAINT") && isName(item[i + 1])) {
    name = nameOf(item[i + 1]);
    i += 2;
  }
  if (isWord(item[i], "PRIMARY") && isWord(item[i + 1], "KEY")) {
    const { cols } = columnList(item, i + 2);
    return { pk: cols };
  }
  if (isWord(item[i], "FOREIGN") && isWord(item[i + 1], "KEY")) {
    let j = i + 2;
    if (isName(item[j]) && !isSym(item[j], "(")) j++; // optional index name
    const local = columnList(item, j);
    const ref = item.findIndex((t, k) => k >= local.next && isWord(t, "REFERENCES"));
    if (ref < 0) return {};
    const target = readName(item, ref + 1);
    if (!target) return {};
    const refCols = columnList(item, target.next).cols;
    return {
      fk: { name, columns: local.cols, refTable: target.parts[target.parts.length - 1], refColumns: refCols },
    };
  }
  return {};
}

const TYPE_STOP = new Set([
  "NOT", "NULL", "DEFAULT", "PRIMARY", "REFERENCES", "UNIQUE", "CHECK", "CONSTRAINT",
  "GENERATED", "AUTO_INCREMENT", "AUTOINCREMENT", "IDENTITY", "COLLATE", "COMMENT",
  "ENABLE", "DISABLE", "ENCODE", "CHARSET", "ON",
]);
const TABLE_ITEM_START = new Set([
  "CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "KEY", "INDEX", "FULLTEXT", "SPATIAL", "EXCLUDE", "PERIOD", "LIKE",
]);

function parseColumn(item: Token[]): { column: ParsedColumn; fk?: ParsedFk } | undefined {
  if (!isName(item[0])) return undefined;
  const name = nameOf(item[0]);
  let i = 1;
  const typeParts: string[] = [];
  while (i < item.length) {
    const t = item[i];
    if (t.kind === "word" && TYPE_STOP.has(t.text)) break;
    if (isWord(t, "CHARACTER") && isWord(item[i + 1], "SET")) break;
    if (isSym(t, "(")) {
      const end = skipParens(item, i);
      const inner = "(" + item.slice(i + 1, end - 1).map((x) => x.text).join("") + ")";
      if (typeParts.length) typeParts[typeParts.length - 1] += inner;
      i = end;
      continue;
    }
    if (isName(t)) typeParts.push(t.kind === "word" ? (t.raw ?? t.text) : t.text);
    else break;
    i++;
  }
  const type = typeParts.join(" ");
  const rest = item.slice(i);
  let primaryKey = false;
  let nullable = true;
  let fk: ParsedFk | undefined;
  for (let k = 0; k < rest.length; k++) {
    if (isWord(rest[k], "PRIMARY") && isWord(rest[k + 1], "KEY")) {
      primaryKey = true;
      nullable = false;
    } else if (isWord(rest[k], "NOT") && isWord(rest[k + 1], "NULL")) nullable = false;
    else if (isWord(rest[k], "REFERENCES")) {
      const target = readName(rest, k + 1);
      if (target) {
        const refCols = columnList(rest, target.next).cols;
        fk = { columns: [name], refTable: target.parts[target.parts.length - 1], refColumns: refCols };
      }
    }
  }
  return { column: { name, type, primaryKey, nullable }, fk };
}

function parseCreateTable(tokens: Token[], at: number, line: number): ParsedTable | undefined {
  let i = at + 1;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT") && isWord(tokens[i + 2], "EXISTS")) i += 3;
  const nm = readName(tokens, i);
  if (!nm) return undefined;
  const table: ParsedTable = {
    name: nm.parts[nm.parts.length - 1],
    schema: nm.parts.length > 1 ? nm.parts[nm.parts.length - 2] : undefined,
    columns: [],
    primaryKey: [],
    foreignKeys: [],
    indexes: [],
    line,
  };
  i = nm.next;
  if (!isSym(tokens[i], "(")) return table; // CREATE TABLE x AS SELECT, LIKE, ...
  const end = skipParens(tokens, i);
  for (const item of splitItems(tokens, i, end)) {
    if (!item.length) continue;
    const first = item[0];
    if (first.kind === "word" && TABLE_ITEM_START.has(first.text)) {
      const c = parseConstraint(item);
      if (c.pk) table.primaryKey = c.pk;
      if (c.fk) table.foreignKeys.push(c.fk);
      // MySQL inline indexes: [UNIQUE] KEY|INDEX name (cols)
      const k = item.findIndex((t) => isWord(t, "KEY") || isWord(t, "INDEX"));
      if (!c.pk && !c.fk && k >= 0 && !isWord(first, "FOREIGN") && !isWord(first, "PRIMARY")) {
        const idxName = isName(item[k + 1]) ? nameOf(item[k + 1]) : "";
        const list = columnList(item, item.findIndex((t, m) => m > k && isSym(t, "(")));
        const cols = list.expression ? [] : list.cols;
        if (cols.length) table.indexes.push({ name: idxName, columns: cols, unique: isWord(first, "UNIQUE") });
      }
      continue;
    }
    const col = parseColumn(item);
    if (!col) continue;
    table.columns.push(col.column);
    if (col.column.primaryKey) table.primaryKey = [...table.primaryKey, col.column.name];
    if (col.fk) table.foreignKeys.push(col.fk);
  }
  for (const c of table.columns) if (table.primaryKey.includes(c.name)) { c.primaryKey = true; c.nullable = false; }
  return table;
}

function parseAlterTable(tokens: Token[]): ParsedAlter | undefined {
  let i = 2;
  if (isWord(tokens[i], "ONLY")) i++;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "EXISTS")) i += 2;
  const nm = readName(tokens, i);
  if (!nm) return undefined;
  const out: ParsedAlter = { table: nm.parts[nm.parts.length - 1], foreignKeys: [] };
  for (let j = nm.next; j < tokens.length; j++) {
    const t = tokens[j];
    const isPk = isWord(t, "PRIMARY") && isWord(tokens[j + 1], "KEY");
    const isFk = isWord(t, "FOREIGN") && isWord(tokens[j + 1], "KEY");
    if (!isPk && !isFk) continue;
    let from = j;
    if (isName(tokens[j - 1]) && isWord(tokens[j - 2], "CONSTRAINT")) from = j - 2;
    const c = parseConstraint(tokens.slice(from));
    if (c.pk) out.primaryKey = c.pk;
    if (c.fk) out.foreignKeys.push(c.fk);
  }
  return out;
}

function parseCreateIndex(tokens: Token[]): ParsedIndex | undefined {
  const unique = tokens.slice(0, 4).some((t) => isWord(t, "UNIQUE"));
  const idx = tokens.findIndex((t) => isWord(t, "INDEX"));
  let i = idx + 1;
  if (isWord(tokens[i], "CONCURRENTLY")) i++;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT")) i += 3;
  const name = readName(tokens, i);
  if (!name) return undefined;
  const on = tokens.findIndex((t, k) => k >= name.next && isWord(t, "ON"));
  if (on < 0) return undefined;
  let j = on + 1;
  if (isWord(tokens[j], "ONLY")) j++;
  const table = readName(tokens, j);
  if (!table) return undefined;
  let k = table.next;
  while (k < tokens.length && !isSym(tokens[k], "(")) k++;
  const list = columnList(tokens, k);
  if (list.expression) return undefined; // an index on an expression is not a plain column index
  return {
    table: table.parts[table.parts.length - 1],
    name: name.parts[name.parts.length - 1],
    columns: list.cols,
    unique,
  };
}

// ------------------------------------------------------------ body analysis

const ALIAS_STOP = new Set([
  "WHERE", "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "CROSS", "NATURAL", "ON", "GROUP", "ORDER", "HAVING",
  "UNION", "INTERSECT", "EXCEPT", "MINUS", "LIMIT", "OFFSET", "FETCH", "FOR", "SET", "USING", "INTO", "WHEN",
  "THEN", "ELSE", "END", "LOOP", "WITH", "RETURNING", "VALUES", "SELECT", "CONNECT", "START", "WINDOW", "OUTER",
  "LATERAL", "STRAIGHT_JOIN", "PARTITION", "TABLESAMPLE", "OPTION", "BEGIN", "IS", "AND", "OR",
]);
const NOT_TABLES = new Set(["DUAL", "SYSDUMMY1", "SELECT", "LATERAL", "TABLE", "UNNEST", "VALUES", "ONLY", "NEW", "OLD", "INSERTED", "DELETED"]);
const SYSTEM_SCHEMAS = new Set(["information_schema", "pg_catalog", "sysibm", "sys", "syscat", "mysql", "performance_schema"]);
const STATEMENT_WORDS = new Set([
  "SELECT", "INSERT", "UPDATE", "DELETE", "MERGE", "IF", "ELSIF", "ELSEIF", "ELSE", "FOR", "WHILE", "RETURN", "DECLARE", "SET",
  "OPEN", "CLOSE", "FETCH", "COMMIT", "ROLLBACK", "SAVEPOINT", "NULL", "RAISE", "CASE", "END", "EXCEPTION", "WHEN", "EXIT",
  "CONTINUE", "GOTO", "LOOP", "BEGIN", "CALL", "EXEC", "EXECUTE", "PERFORM", "WITH", "VALUES", "TRUNCATE", "SIGNAL", "RESIGNAL",
  "LEAVE", "ITERATE", "REPEAT", "UNTIL", "PRAGMA", "CREATE", "DROP", "ALTER", "GRANT", "REVOKE", "LOCK", "USING", "THEN",
]);
const FUNCTION_FROM = new Set(["EXTRACT", "TRIM", "SUBSTRING", "OVERLAY"]);

export interface BodyRefs {
  reads: Set<string>;
  writes: Set<string>;
  calls: Set<string>;
  /** Statements that look like a plain call, "name(...);". Only meaningful when the name is a known routine. */
  bareCalls: Set<string>;
  dynamic: boolean;
}

/** Finds the tables a block of SQL reads and writes, and the routines it calls. */
export function analyzeBody(tokens: Token[]): BodyRefs {
  const refs: BodyRefs = { reads: new Set(), writes: new Set(), calls: new Set(), bareCalls: new Set(), dynamic: false };

  // Common table expressions are not real tables.
  const ctes = new Set<string>();
  for (let i = 1; i + 2 < tokens.length; i++) {
    if (
      isName(tokens[i]) &&
      isWord(tokens[i + 1], "AS") &&
      isSym(tokens[i + 2], "(") &&
      (isWord(tokens[i - 1], "WITH") || isWord(tokens[i - 1], "RECURSIVE") || isSym(tokens[i - 1], ","))
    ) {
      ctes.add(nameOf(tokens[i]).toLowerCase());
    }
  }

  const table = (i: number, target = false): { name: string; next: number } | undefined => {
    if (isWord(tokens[i], "ONLY")) i++;
    if (isWord(tokens[i], "TABLE") && !isSym(tokens[i + 1], "(")) i++;
    const nm = readName(tokens, i);
    if (!nm) return undefined;
    if (!target && isSym(tokens[nm.next], "(")) return undefined; // function or table function
    const last = nm.parts[nm.parts.length - 1];
    const lower = last.toLowerCase();
    if (tokens[i].kind === "word" && NOT_TABLES.has(tokens[i].text) && nm.parts.length === 1) return undefined;
    if (NOT_TABLES.has(last.toUpperCase()) && nm.parts.length === 1) return undefined;
    if (nm.parts.length > 1 && SYSTEM_SCHEMAS.has(nm.parts[0].toLowerCase())) return undefined;
    if (ctes.has(lower)) return undefined;
    if (last.startsWith("@") || last.startsWith("#")) return undefined; // variables and temp tables
    return { name: last, next: nm.next };
  };

  // Parenthesis stack records the word in front of each "(".
  const parens: string[] = [];
  const consumed = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isSym(t, "(")) {
      parens.push(tokens[i - 1]?.kind === "word" ? tokens[i - 1].text : "");
      continue;
    }
    if (isSym(t, ")")) {
      parens.pop();
      continue;
    }
    if (t.kind !== "word" || consumed.has(i)) continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (
      !STATEMENT_WORDS.has(t.text) &&
      (isSym(prev, ";") || (prev?.kind === "word" && ["BEGIN", "THEN", "ELSE", "LOOP"].includes(prev.text)))
    ) {
      const nm = readName(tokens, i);
      if (nm && (isSym(tokens[nm.next], "(") || isSym(tokens[nm.next], ";"))) refs.bareCalls.add(nm.parts.join("."));
    }

    switch (t.text) {
      case "INSERT": {
        const into = tokens.findIndex((x, k) => k > i && k <= i + 3 && isWord(x, "INTO"));
        if (into > 0) {
          const r = table(into + 1, true);
          if (r) refs.writes.add(r.name);
        }
        break;
      }
      case "MERGE":
        if (isWord(next, "INTO")) {
          const r = table(i + 2, true);
          if (r) refs.writes.add(r.name);
        }
        break;
      case "TRUNCATE": {
        const r = table(i + 1);
        if (r) refs.writes.add(r.name);
        break;
      }
      case "UPDATE": {
        if (prev && prev.kind === "word" && ["ON", "FOR", "OR", "OF", "BEFORE", "AFTER", "KEY", "DELETE", "INSERT", "INSTEAD"].includes(prev.text)) break;
        const r = table(i + 1);
        if (!r) break;
        const set = tokens.findIndex((x, k) => k >= r.next && k <= r.next + 3 && isWord(x, "SET"));
        if (set >= 0) refs.writes.add(r.name);
        break;
      }
      case "DELETE": {
        if (isWord(next, "FROM")) {
          const r = table(i + 2);
          if (r) refs.writes.add(r.name);
          consumed.add(i + 1);
        }
        break;
      }
      case "FROM":
      case "JOIN": {
        if (t.text === "FROM") {
          if (FUNCTION_FROM.has(parens[parens.length - 1] ?? "")) break;
          if (isWord(prev, "DISTINCT")) break;
        }
        let j = i + 1;
        for (;;) {
          const r = table(j);
          if (!r) break;
          refs.reads.add(r.name);
          j = r.next;
          if (isWord(tokens[j], "AS")) j += 2;
          else if (isName(tokens[j]) && !(tokens[j].kind === "word" && ALIAS_STOP.has(tokens[j].text))) j++;
          if (t.text === "FROM" && isSym(tokens[j], ",")) j++;
          else break;
        }
        break;
      }
      case "CALL":
      case "EXEC":
      case "PERFORM":
      case "EXECUTE": {
        if (t.text === "EXECUTE" && (isWord(next, "IMMEDIATE") || next?.kind === "string" || isSym(next, "("))) {
          refs.dynamic = true;
          break;
        }
        let j = i + 1;
        if (t.text === "EXECUTE" && (isWord(next, "FUNCTION") || isWord(next, "PROCEDURE"))) j++;
        if (t.text === "EXEC" && isSym(next, "(")) {
          refs.dynamic = true;
          break;
        }
        const nm = readName(tokens, j);
        if (nm && nm.parts[0].toLowerCase() !== "sp_executesql") refs.calls.add(nm.parts.join("."));
        else if (nm) refs.dynamic = true;
        break;
      }
      case "PREPARE":
        refs.dynamic = true;
        break;
      default:
        if (t.text === "SP_EXECUTESQL") refs.dynamic = true;
    }
  }
  return refs;
}

// ------------------------------------------------------------ top level

function parseRoutine(stmt: Statement, kind: "procedure" | "function" | "trigger" | "package"): ParsedRoutine | undefined {
  const tokens = stmt.tokens;
  const at = tokens.findIndex((t, i) => i > 0 && t.kind === "word" && ["PROCEDURE", "FUNCTION", "TRIGGER", "PACKAGE"].includes(t.text));
  let i = at + 1;
  let isBody = false;
  if (kind === "package") {
    if (isWord(tokens[i], "BODY")) {
      isBody = true;
      i++;
    } else return undefined; // package specification: declarations only
  }
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT")) i += 3;
  const nm = readName(tokens, i);
  if (!nm) return undefined;
  const body = tokens.slice(nm.next);

  // PostgreSQL bodies live in a dollar-quoted string right after AS.
  const extra: Token[] = [];
  for (let k = 0; k < body.length; k++) {
    if (body[k].kind === "string" && isWord(body[k - 1], "AS")) extra.push(...tokenize(body[k].text));
  }
  const refs = analyzeBody([...body, ...extra]);
  let tableName: string | undefined;
  if (kind === "trigger") {
    const on = body.findIndex((t) => isWord(t, "ON"));
    const tn = on >= 0 ? readName(body, on + 1) : undefined;
    tableName = tn?.parts[tn.parts.length - 1];
  }
  void isBody;
  return {
    name: nm.parts[nm.parts.length - 1],
    schema: nm.parts.length > 1 ? nm.parts[nm.parts.length - 2] : undefined,
    kind,
    reads: [...refs.reads],
    writes: [...refs.writes],
    calls: [...refs.calls],
    bareCalls: [...refs.bareCalls],
    table: tableName,
    dynamicSql: refs.dynamic,
    line: stmt.line,
  };
}

export function parseSql(text: string): ParsedSql {
  const out: ParsedSql = { tables: [], alters: [], indexes: [], routines: [] };
  for (const stmt of splitStatements(text)) {
    const t = stmt.tokens;
    if (t[0]?.text === "ALTER" && isWord(t[1], "TABLE")) {
      const a = parseAlterTable(t);
      if (a) out.alters.push(a);
      continue;
    }
    if (t[0]?.text !== "CREATE") continue;

    const rk = routineKindOf(t);
    if (rk) {
      const r = parseRoutine(stmt, rk);
      if (r) out.routines.push(r);
      continue;
    }
    const obj = t.findIndex((x, i) => i > 0 && i < 12 && x.kind === "word" && ["TABLE", "VIEW", "INDEX"].includes(x.text));
    if (obj < 0) continue;
    const word = t[obj].text;
    if (word === "TABLE") {
      const tbl = parseCreateTable(t, obj, stmt.line);
      if (tbl) out.tables.push(tbl);
    } else if (word === "INDEX") {
      const idx = parseCreateIndex(t);
      if (idx) out.indexes.push(idx);
    } else {
      let i = obj + 1;
      if (isWord(t[i], "IF") && isWord(t[i + 1], "NOT")) i += 3;
      const nm = readName(t, i);
      if (!nm) continue;
      const as = t.findIndex((x, k) => k >= nm.next && isWord(x, "AS"));
      const refs = analyzeBody(as >= 0 ? t.slice(as + 1) : []);
      out.routines.push({
        name: nm.parts[nm.parts.length - 1],
        schema: nm.parts.length > 1 ? nm.parts[nm.parts.length - 2] : undefined,
        kind: "view",
        reads: [...refs.reads],
        writes: [],
        calls: [],
        bareCalls: [],
        dynamicSql: false,
        line: stmt.line,
      });
    }
  }
  return out;
}
