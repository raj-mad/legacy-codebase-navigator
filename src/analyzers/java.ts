import { fileURLToPath } from "node:url";
import { Language, Parser } from "web-tree-sitter";
import type { Node } from "web-tree-sitter";
import type { Analyzer } from "./analyzer.js";
import type { ModelBuilder } from "../model.js";
import type { Component, DependencyKind } from "../types.js";

// Java analyzer for Spring-style code, built on a tree-sitter syntax tree.
// Known gaps: XML-configured wiring and MyBatis mapper XML.

const CLASS_ANNOTATIONS: Record<string, Component["kind"]> = {
  RestController: "controller",
  Controller: "controller",
  Service: "service",
  Repository: "repository",
  Entity: "entity",
  Component: "other",
};

const HTTP_ANNOTATIONS: Record<string, string> = {
  GetMapping: "GET",
  PostMapping: "POST",
  PutMapping: "PUT",
  DeleteMapping: "DELETE",
  PatchMapping: "PATCH",
};

const LISTENERS: Record<string, string> = {
  JmsListener: "jms",
  KafkaListener: "kafka",
  RabbitListener: "rabbitmq",
  SqsListener: "sqs",
};

const LISTENER_KEYS = ["destination", "topics", "queues", "queueNames", "value"];
const TYPE_DECLARATIONS = new Set([
  "class_declaration",
  "interface_declaration",
  "enum_declaration",
  "record_declaration",
  "annotation_type_declaration",
]);

const GRAMMAR_URL = new URL("../../grammars/tree-sitter-java.wasm", import.meta.url);

let parserPromise: Promise<Parser> | undefined;

function getParser(): Promise<Parser> {
  parserPromise ??= (async () => {
    await Parser.init();
    const parser = new Parser();
    parser.setLanguage(await Language.load(fileURLToPath(GRAMMAR_URL)));
    return parser;
  })();
  return parserPromise;
}

function joinPath(...parts: string[]): string {
  const cleaned = parts.map((p) => p.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  return "/" + cleaned.join("/");
}

function stringLiteralValue(node: Node): string {
  const t = node.text;
  if (t.startsWith('"""')) return t.slice(3, t.endsWith('"""') ? -3 : undefined);
  return t.slice(1, -1);
}

const line = (n: Node) => n.startPosition.row + 1;

type Constants = Map<string, string>;

/** Folds string literals, "a" + "b" concatenations and known constants. */
function foldString(n: Node, consts: Constants): string | undefined {
  switch (n.type) {
    case "string_literal":
      return stringLiteralValue(n);
    case "parenthesized_expression":
      return n.namedChildren[0] ? foldString(n.namedChildren[0], consts) : undefined;
    case "identifier":
      return consts.get(n.text);
    case "field_access": {
      const f = n.childForFieldName("field");
      return f ? consts.get(f.text) : undefined;
    }
    case "binary_expression": {
      if (n.childForFieldName("operator")?.text !== "+") return undefined;
      const l = n.childForFieldName("left");
      const r = n.childForFieldName("right");
      const a = l ? foldString(l, consts) : undefined;
      const b = r ? foldString(r, consts) : undefined;
      return a != null && b != null ? a + b : undefined;
    }
    default:
      return undefined;
  }
}

/** All strings an annotation value can stand for: a literal, a constant or an array of them. */
function foldStrings(n: Node, consts: Constants): string[] {
  if (n.type === "element_value_array_initializer" || n.type === "array_initializer") {
    return n.namedChildren.flatMap((c) => foldStrings(c, consts));
  }
  const s = foldString(n, consts);
  return s === undefined ? [] : [s];
}

interface Ann {
  name: string;
  node: Node;
  args: Map<string, Node>;
}

function annotationOf(node: Node): Ann {
  const name = (node.childForFieldName("name")?.text ?? "").split(".").pop() ?? "";
  const args = new Map<string, Node>();
  const list = node.childForFieldName("arguments");
  for (const c of list?.namedChildren ?? []) {
    if (c.type === "element_value_pair") {
      const k = c.childForFieldName("key");
      const v = c.childForFieldName("value");
      if (k && v) args.set(k.text, v);
    } else if (!args.has("value")) {
      args.set("value", c);
    }
  }
  return { name, node, args };
}

function annotationsOf(decl: Node): Ann[] {
  const mods = decl.namedChildren.find((c) => c.type === "modifiers");
  return (mods?.namedChildren ?? [])
    .filter((c) => c.type === "annotation" || c.type === "marker_annotation")
    .map(annotationOf);
}

function argStrings(a: Ann, keys: string[], consts: Constants): string[] {
  for (const k of keys) {
    const v = a.args.get(k);
    if (v) return foldStrings(v, consts);
  }
  return [];
}

function collectConstants(root: Node): Constants {
  const consts: Constants = new Map();
  for (const f of root.descendantsOfType("field_declaration")) {
    const mods = f.namedChildren.find((c) => c.type === "modifiers")?.text ?? "";
    if (!/\bfinal\b/.test(mods)) continue;
    for (const d of f.childrenForFieldName("declarator")) {
      const name = d.childForFieldName("name")?.text;
      const value = d.childForFieldName("value");
      if (!name || !value) continue;
      const s = foldString(value, consts);
      if (s !== undefined) consts.set(name, s);
    }
  }
  return consts;
}

/** Type names mentioned in a type expression. Names inside type arguments are flagged. */
function typeRefs(n: Node, inArgs = false): { name: string; generic: boolean }[] {
  if (n.type === "type_identifier") return [{ name: n.text, generic: inArgs }];
  // org.example.Foo is one reference to Foo. The package parts are not types.
  if (n.type === "scoped_type_identifier") {
    const last = n.namedChildren[n.namedChildren.length - 1];
    return last?.type === "type_identifier" ? [{ name: last.text, generic: inArgs }] : [];
  }
  const here = inArgs || n.type === "type_arguments";
  return n.namedChildren.flatMap((c) => typeRefs(c, here));
}

const SQL_SHAPES: { re: RegExp; op: "read" | "write" }[] = [
  { re: /\bSELECT\b[\s\S]*\bFROM\s+[A-Za-z_]/i, op: "read" },
  { re: /\bINSERT\s+INTO\s+[A-Za-z_]/i, op: "write" },
  { re: /\bUPDATE\s+[A-Za-z_][\w.$]*\s+SET\b/i, op: "write" },
  { re: /\bDELETE\s+FROM\s+[A-Za-z_]/i, op: "write" },
  { re: /\bMERGE\s+INTO\s+[A-Za-z_]/i, op: "write" },
];

const SQL_KEYWORDS = new Set(["select", "set", "values", "where", "dual"]);

class FileAnalysis {
  private owner: string | undefined;

  constructor(
    private file: string,
    private b: ModelBuilder,
    private consts: Constants,
  ) {}

  private ref(n: Node) {
    return { file: this.file, line: line(n) };
  }

  private depend(kind: DependencyKind, typeExpr: Node | null | undefined, at: Node = typeExpr as Node): void {
    if (!this.owner || !typeExpr) return;
    for (const r of typeRefs(typeExpr)) {
      this.b.dependency({
        from: this.owner,
        to: r.name,
        kind: r.generic ? "generic" : kind,
        ref: this.ref(at),
      });
    }
  }

  private visitReferences(node: Node): void {
    switch (node.type) {
      case "field_declaration":
        this.depend("field", node.childForFieldName("type"));
        // A join table or element collection table has no entity class, but the table is real.
        for (const a of annotationsOf(node)) {
          if (a.name !== "JoinTable" && a.name !== "CollectionTable") continue;
          const table = argStrings(a, ["name"], this.consts)[0];
          if (!table || !this.owner) continue;
          this.b.dataAccess.push({
            id: this.b.id("data"),
            kind: "jpa-entity",
            target: table,
            operation: "unknown",
            owner: this.owner,
            ref: this.ref(node),
          });
        }
        break;
      case "local_variable_declaration":
        this.depend("local", node.childForFieldName("type"));
        break;
      case "object_creation_expression":
        this.depend("creates", node.childForFieldName("type"));
        break;
      case "constructor_declaration":
        for (const p of node.childForFieldName("parameters")?.namedChildren ?? []) {
          this.depend("constructor", p.childForFieldName("type"), p);
        }
        break;
      case "method_declaration":
        this.depend("signature", node.childForFieldName("type"));
        for (const p of node.childForFieldName("parameters")?.namedChildren ?? []) {
          this.depend("signature", p.childForFieldName("type"), p);
        }
        break;
      case "method_invocation": {
        const obj = node.childForFieldName("object");
        if (obj?.type === "identifier" && /^[A-Z]/.test(obj.text)) {
          this.b.dependency({
            from: this.owner ?? "",
            to: obj.text,
            kind: "static-call",
            ref: this.ref(node),
          });
        }
        break;
      }
    }
  }

  visit(node: Node, classStack: string[], base: string): void {
    if (TYPE_DECLARATIONS.has(node.type)) {
      this.visitType(node, classStack);
      return;
    }
    this.visitReferences(node);
    if (node.type === "method_declaration") {
      this.visitMethod(node, classStack, base);
    }
    if (node.type === "string_literal" || node.type === "binary_expression") {
      const folded = foldString(node, this.consts);
      if (folded !== undefined) {
        this.sqlFromString(folded, node);
        return;
      }
    }
    if (node.type === "method_invocation") this.visitInvocation(node);
    for (const c of node.namedChildren) this.visit(c, classStack, base);
  }

  private visitType(node: Node, outer: string[]): void {
    const simple = node.childForFieldName("name")?.text;
    if (!simple) return;
    const stack = [...outer, simple];
    const qualified = stack.join(".");
    const anns = annotationsOf(node);
    const outerOwner = this.owner;
    const typeId = this.b.id("type");

    let kind: Component["kind"] | undefined;
    let table: string | undefined;
    let classBase = "";
    for (const a of anns) {
      if (CLASS_ANNOTATIONS[a.name]) kind = CLASS_ANNOTATIONS[a.name];
      if (a.name === "Table") table = argStrings(a, ["name"], this.consts)[0];
      if (a.name === "RequestMapping") {
        classBase = argStrings(a, ["value", "path"], this.consts)[0] ?? "";
      }
    }

    this.owner = typeId;
    let componentId: string | undefined;
    if (kind) {
      componentId = this.b.id("cmp");
      this.b.components.push({
        id: componentId,
        name: qualified,
        kind,
        language: "java",
        ref: this.ref(node),
      });
      if (kind === "entity") {
        this.b.dataAccess.push({
          id: this.b.id("data"),
          kind: "jpa-entity",
          target: table ?? simple,
          operation: "unknown",
          owner: typeId,
          ref: this.ref(node),
        });
      }
    }

    for (const a of anns) this.commonAnnotation(a);

    this.b.types.push({
      id: typeId,
      name: qualified,
      ref: this.ref(node),
      componentId,
    });
    if (outerOwner) {
      this.b.dependency({
        from: outerOwner,
        to: simple,
        toId: typeId,
        kind: "contains",
        ref: this.ref(node),
      });
    }
    for (const c of node.namedChildren) {
      if (c.type === "superclass") this.depend("extends", c);
      else if (c.type === "super_interfaces") this.depend("implements", c);
      else if (c.type === "extends_interfaces") this.depend("extends", c);
    }

    const body = node.childForFieldName("body");
    // Annotations on the type are handled above, so only walk the body.
    for (const c of body?.namedChildren ?? []) this.visit(c, stack, classBase);
    this.owner = outerOwner;
  }

  private visitMethod(node: Node, classStack: string[], base: string): void {
    const name = node.childForFieldName("name")?.text;
    if (!name) return;
    const controller = classStack.join(".") || undefined;
    for (const a of annotationsOf(node)) {
      this.commonAnnotation(a);
      const mapping = this.mappingOf(a);
      if (!mapping) continue;
      const paths = mapping.paths.length ? mapping.paths : [""];
      for (const method of mapping.methods) {
        for (const p of paths) {
          this.b.endpoints.push({
            id: this.b.id("ep"),
            method,
            path: joinPath(base, p),
            handler: name,
            controller,
            owner: this.owner,
            ref: this.ref(a.node),
          });
        }
      }
    }
  }

  private mappingOf(a: Ann): { methods: string[]; paths: string[] } | undefined {
    const paths = argStrings(a, ["value", "path"], this.consts);
    if (HTTP_ANNOTATIONS[a.name]) return { methods: [HTTP_ANNOTATIONS[a.name]], paths };
    if (a.name !== "RequestMapping") return undefined;
    const m = a.args.get("method");
    const methods = m ? [...m.text.matchAll(/RequestMethod\.(\w+)/g)].map((x) => x[1]) : [];
    return { methods: methods.length ? methods : ["ANY"], paths };
  }

  /** Annotations that matter on both types and methods. */
  private commonAnnotation(a: Ann): void {
    if (LISTENERS[a.name]) {
      for (const dest of argStrings(a, LISTENER_KEYS, this.consts)) {
        this.b.messaging.push({
          id: this.b.id("msg"),
          role: "consumer",
          technology: LISTENERS[a.name],
          destination: dest,
          owner: this.owner,
          ref: this.ref(a.node),
        });
      }
    }
    if (a.name === "Procedure") {
      const proc = argStrings(a, ["procedureName", "name", "value"], this.consts)[0];
      if (proc) {
        this.b.dataAccess.push({
          id: this.b.id("data"),
          kind: "stored-procedure",
          target: proc,
          operation: "call",
          owner: this.owner,
          ref: this.ref(a.node),
        });
      }
    }
  }

  private visitInvocation(node: Node): void {
    const name = node.childForFieldName("name")?.text;
    const args = node.childForFieldName("arguments")?.namedChildren ?? [];
    const first = args[0] && foldString(args[0], this.consts);
    if (name === "withProcedureName" && first) {
      this.b.dataAccess.push({
        id: this.b.id("data"),
        kind: "stored-procedure",
        target: first,
        operation: "call",
        owner: this.owner,
        ref: this.ref(node),
      });
      return;
    }
    const obj = node.childForFieldName("object")?.text.replace(/^this\./, "");
    const tech = obj && /^(jms|kafka|rabbit|sqs)Template$/.exec(obj)?.[1];
    if (tech && name && ["convertAndSend", "send", "sendAndReceive"].includes(name) && first) {
      this.b.messaging.push({
        id: this.b.id("msg"),
        role: "producer",
        technology: tech === "rabbit" ? "rabbitmq" : tech,
        destination: first,
        owner: this.owner,
        ref: this.ref(node),
      });
    }
  }

  private sqlFromString(text: string, node: Node): void {
    const call =
      /\{\s*(?:\?\s*=\s*)?call\s+([\w.$]+)/i.exec(text)?.[1] ??
      /\bCALL\s+([\w.$]+)\s*\(/i.exec(text)?.[1];
    if (call) {
      this.b.dataAccess.push({
        id: this.b.id("data"),
        kind: "stored-procedure",
        target: call,
        operation: "call",
        owner: this.owner,
        ref: this.ref(node),
      });
      return;
    }
    const shape = SQL_SHAPES.find((s) => s.re.test(text));
    if (!shape) return;
    const seen = new Set<string>();
    for (const m of text.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([A-Za-z_][\w.$]*)/gi)) {
      const table = m[1];
      const key = table.toLowerCase();
      if (seen.has(key) || SQL_KEYWORDS.has(key)) continue;
      seen.add(key);
      this.b.dataAccess.push({
        id: this.b.id("data"),
        kind: "sql",
        target: table,
        operation: shape.op,
        owner: this.owner,
        ref: this.ref(node),
      });
    }
  }
}

export const javaAnalyzer: Analyzer = {
  language: "java",
  extensions: [".java"],

  async analyze(file, b) {
    const parser = await getParser();
    const tree = parser.parse(file.text);
    if (!tree) return;
    try {
      const root = tree.rootNode;
      new FileAnalysis(file.relPath, b, collectConstants(root)).visit(root, [], "");
    } finally {
      tree.delete();
    }
  },
};
