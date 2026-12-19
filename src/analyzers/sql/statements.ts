import { tokenize, type Token } from "./tokenize.js";

export interface Statement {
  tokens: Token[];
  line: number;
}

const OBJECT_WORDS = new Set(["TABLE", "VIEW", "INDEX", "PROCEDURE", "FUNCTION", "TRIGGER", "PACKAGE"]);
const END_FOLLOWERS = new Set(["IF", "LOOP", "WHILE", "FOR", "REPEAT"]);

/** The routine-like object a statement creates, or undefined for other statements. */
export function routineKindOf(tokens: Token[]): "procedure" | "function" | "trigger" | "package" | undefined {
  if (tokens[0]?.text !== "CREATE") return undefined;
  for (let i = 1; i < Math.min(tokens.length, 24); i++) {
    const t = tokens[i];
    if (t.kind !== "word" || !OBJECT_WORDS.has(t.text)) continue;
    if (t.text === "PROCEDURE") return "procedure";
    if (t.text === "FUNCTION") return "function";
    if (t.text === "TRIGGER") return "trigger";
    if (t.text === "PACKAGE") return "package";
    return undefined;
  }
  return undefined;
}

/**
 * Splits a script into statements. Routine bodies contain semicolons, so a
 * routine ends at a terminator token, or at a semicolon once its BEGIN and END
 * balance (a package body ends at its closing END).
 */
export function splitStatements(text: string): Statement[] {
  const tokens = tokenize(text);
  const out: Statement[] = [];
  let cur: Token[] = [];

  let kind: ReturnType<typeof routineKindOf>;
  let depth = 0;
  let seenBegin = false;
  let stringBody = false;
  let seenExecute = false;

  const flush = () => {
    if (cur.length) out.push({ tokens: cur, line: cur[0].line });
    cur = [];
    kind = undefined;
    depth = 0;
    seenBegin = false;
    stringBody = false;
    seenExecute = false;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === "term") {
      flush();
      continue;
    }

    // A new CREATE right after a semicolon cannot be part of a finished-looking routine.
    if (
      kind &&
      kind !== "package" &&
      t.kind === "word" &&
      t.text === "CREATE" &&
      depth <= 0 &&
      !seenBegin &&
      cur[cur.length - 1]?.text === ";"
    ) {
      cur.pop();
      flush();
    }

    cur.push(t);
    if (cur.length <= 24 && kind === undefined) kind = routineKindOf(cur);

    if (kind && t.kind === "word") {
      const prev = tokens[i - 1];
      const next = tokens[i + 1];
      if (t.text === "BEGIN") {
        depth++;
        seenBegin = true;
      } else if (t.text === "CASE" && prev?.text !== "END") {
        depth++;
      } else if (t.text === "END") {
        if (!(next?.kind === "word" && END_FOLLOWERS.has(next.text))) depth--;
      } else if (t.text === "EXECUTE") {
        seenExecute = true;
      }
    }
    if (kind && t.kind === "string" && tokens[i - 1]?.text === "AS") stringBody = true;

    if (t.kind === "symbol" && t.text === ";") {
      if (!kind) {
        flush();
      } else if (kind === "package") {
        if (depth < 0) flush();
      } else if (depth <= 0 && (seenBegin || stringBody || (kind === "trigger" && seenExecute))) {
        flush();
      }
    }
  }
  flush();
  return out;
}
