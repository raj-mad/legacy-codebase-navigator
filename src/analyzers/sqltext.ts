// Finds the tables and procedures named inside a string that holds SQL. It
// needs a statement shape (SELECT ... FROM, INSERT INTO, ...), so prose that
// only contains the words "select" or "update" is ignored. Shared by the
// analyzers of languages that embed SQL in strings.

export interface SqlAccess {
  kind: "sql" | "stored-procedure";
  target: string;
  operation: "read" | "write" | "call";
}

const SQL_SHAPES: { re: RegExp; op: "read" | "write" }[] = [
  { re: /\bSELECT\b[\s\S]*\bFROM\s+["`\[]?[A-Za-z_]/i, op: "read" },
  { re: /\bINSERT\s+INTO\s+["`\[]?[A-Za-z_]/i, op: "write" },
  { re: /\bUPDATE\s+["`\[]?[A-Za-z_][\w.$]*["`\]]?(?:\s+(?:AS\s+)?[A-Za-z_]\w*)?\s+SET\b/i, op: "write" },
  { re: /\bDELETE\s+FROM\s+["`\[]?[A-Za-z_]/i, op: "write" },
  { re: /\bMERGE\s+INTO\s+["`\[]?[A-Za-z_]/i, op: "write" },
];

// Words that follow FROM, INTO or UPDATE in ordinary sentences ("Select an item from the list").
const SQL_KEYWORDS = new Set([
  "select", "set", "values", "where", "dual",
  "the", "a", "an", "this", "that", "these", "those", "it", "your", "my", "our", "their", "which", "each", "every", "any",
]);

export function sqlAccesses(text: string): SqlAccess[] {
  const call =
    /\{\s*(?:\?\s*=\s*)?call\s+([\w.$]+)/i.exec(text)?.[1] ??
    /\bCALL\s+([\w.$]+)\s*\(/i.exec(text)?.[1];
  if (call) return [{ kind: "stored-procedure", target: call, operation: "call" }];

  if (!SQL_SHAPES.some((x) => x.re.test(text))) return [];

  // WITH inserted AS (INSERT ...) SELECT ... FROM inserted: "inserted" is a name inside the statement, not a table.
  const ctes = new Set<string>();
  for (const m of text.matchAll(/(?:\bWITH|,)\s*(?:RECURSIVE\s+)?([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*AS\s*(?:NOT\s+MATERIALIZED\s*|MATERIALIZED\s*)?\(/gi)) {
    ctes.add(m[1].toLowerCase());
  }

  // Each table gets the operation of the keyword in front of it, so a write inside a WITH is a write.
  const out: SqlAccess[] = [];
  const seen = new Set<string>();
  const add = (table: string, operation: "read" | "write") => {
    const key = table.toLowerCase();
    if (SQL_KEYWORDS.has(key) || ctes.has(key)) return;
    const id = `${operation} ${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ kind: "sql", target: table, operation });
  };
  // Quoted names ("user", `user`, [user]) are tables too.
  const name = "[\"`\\[]?([A-Za-z_][\\w.$]*)[\"`\\]]?";
  for (const m of text.matchAll(new RegExp(`\\b(?:INSERT\\s+INTO|MERGE\\s+INTO|DELETE\\s+FROM)\\s+${name}`, "gi"))) add(m[1], "write");
  // UPDATE needs its SET, so "FOR UPDATE" and prose do not count.
  for (const m of text.matchAll(new RegExp(`\\bUPDATE\\s+${name}(?:\\s+(?:AS\\s+)?[A-Za-z_]\\w*)?\\s+SET\\b`, "gi"))) add(m[1], "write");
  for (const m of text.matchAll(new RegExp(`(?<!DELETE\\s+)\\b(?:FROM|JOIN)\\s+${name}`, "gi"))) add(m[1], "read");
  return out;
}
