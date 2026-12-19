// A small SQL tokenizer that works for Oracle, DB2, PostgreSQL and MySQL
// scripts. It does not validate SQL. It only has to find where statements
// end and which words and names appear inside them.

export type TokenKind = "word" | "ident" | "string" | "number" | "symbol" | "term";

export interface Token {
  kind: TokenKind;
  /** Words are upper-cased. Quoted identifiers keep their text. Strings keep their raw body. */
  text: string;
  /** Original spelling of a word, for names. */
  raw?: string;
  line: number;
}

const isWordStart = (c: string) => /[A-Za-z_#@$]/.test(c);
const isWordPart = (c: string) => /[A-Za-z0-9_#$@]/.test(c);

/**
 * Splits a script into tokens. Comments are dropped. A "term" token marks a
 * script-level terminator: a "/" alone on a line (Oracle), a DELIMITER or
 * "--#SET TERMINATOR" value (MySQL, DB2).
 */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  let terminator: string | undefined; // custom statement terminator, if any
  let lineStart = true; // only whitespace seen so far on this line
  const n = text.length;

  const push = (kind: TokenKind, t: string, l = line) => out.push({ kind, text: t, line: l });

  while (i < n) {
    const c = text[i];

    if (c === "\n") {
      line++;
      i++;
      lineStart = true;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }

    // DB2 command-line directive: --#SET TERMINATOR @
    if (c === "-" && text.startsWith("--#SET TERMINATOR", i)) {
      const end = text.indexOf("\n", i);
      const rest = text.slice(i + "--#SET TERMINATOR".length, end < 0 ? n : end).trim();
      terminator = rest && rest !== ";" ? rest : undefined;
      i = end < 0 ? n : end;
      continue;
    }

    // Comments
    if (c === "-" && text[i + 1] === "-") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      for (let k = i; k < stop; k++) if (text[k] === "\n") line++;
      i = stop;
      continue;
    }

    // MySQL client command: DELIMITER $$
    if (lineStart && /^delimiter\s/i.test(text.slice(i, i + 10))) {
      const end = text.indexOf("\n", i);
      const rest = text.slice(i + 9, end < 0 ? n : end).trim();
      terminator = rest && rest !== ";" ? rest : undefined;
      i = end < 0 ? n : end;
      continue;
    }

    // Oracle and SQL*Plus: a "/" alone on a line ends the block.
    if (c === "/" && lineStart) {
      let j = i + 1;
      while (j < n && (text[j] === " " || text[j] === "\t" || text[j] === "\r")) j++;
      if (j >= n || text[j] === "\n") {
        push("term", "/");
        i = j;
        continue;
      }
    }
    lineStart = false;

    if (terminator && text.startsWith(terminator, i)) {
      push("term", terminator);
      i += terminator.length;
      continue;
    }

    // Strings
    if (c === "'") {
      const startLine = line;
      let j = i + 1;
      let body = "";
      while (j < n) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") {
            body += "'";
            j += 2;
            continue;
          }
          break;
        }
        if (text[j] === "\n") line++;
        body += text[j++];
      }
      push("string", body, startLine);
      i = j + 1;
      continue;
    }

    // PostgreSQL dollar quoting: $$ ... $$ or $tag$ ... $tag$
    if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (m) {
        const open = m[0];
        const end = text.indexOf(open, i + open.length);
        const stop = end < 0 ? n : end;
        const body = text.slice(i + open.length, stop);
        const startLine = line;
        for (const ch of body) if (ch === "\n") line++;
        push("string", body, startLine);
        i = end < 0 ? n : end + open.length;
        continue;
      }
    }

    // Quoted identifiers
    if (c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      const end = text.indexOf(close, i + 1);
      if (end > 0 && !text.slice(i + 1, end).includes("\n")) {
        push("ident", text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
    }

    if (isWordStart(c)) {
      let j = i + 1;
      while (j < n && isWordPart(text[j]) && !(terminator && text.startsWith(terminator, j))) j++;
      out.push({ kind: "word", text: text.slice(i, j).toUpperCase(), raw: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9.]/.test(text[j])) j++;
      push("number", text.slice(i, j));
      i = j;
      continue;
    }
    push("symbol", c);
    i++;
  }
  return out;
}
