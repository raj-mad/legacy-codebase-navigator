import { fileURLToPath } from "node:url";
import { Language, Parser } from "web-tree-sitter";
import type { Node } from "web-tree-sitter";
import type { Analyzer } from "./analyzer.js";
import type { ModelBuilder } from "../model.js";
import type { Component, DependencyKind, Endpoint } from "../types.js";
import { sqlAccesses } from "./sqltext.js";

// Rust analyzer built on a tree-sitter syntax tree. It reads web routes
// (actix-web, axum, rocket), SQL (sqlx, rusqlite and other string queries,
// diesel tables and sea-orm entities), messaging (rdkafka, lapin, async-nats,
// the AWS SQS client, redis) and the type dependencies between structs,
// enums, traits and functions.
//
// Known gaps: routes built in one function and nested from another (axum
// nest of a router returned by a function), warp filters, macro generated
// code, and trait method dispatch.

const GRAMMAR_URL = new URL("../../grammars/tree-sitter-rust.wasm", import.meta.url);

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

const line = (n: Node) => n.startPosition.row + 1;

const HTTP_METHODS: Record<string, string> = {
  get: "GET",
  post: "POST",
  put: "PUT",
  delete: "DELETE",
  patch: "PATCH",
  head: "HEAD",
  options: "OPTIONS",
  any: "ANY",
};

const ENTITY_DERIVES = new Set([
  "FromRow", "Queryable", "Insertable", "Selectable", "Identifiable", "AsChangeset", "DeriveEntityModel",
]);

const DEPENDENCY_SKIP = new Set(["Self"]);

// -------------------------------------------------------------- helpers

function joinPath(...parts: string[]): string {
  const cleaned = parts.map((p) => p.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  return "/" + cleaned.join("/");
}

/** Text of a string literal without its quotes, or undefined for other nodes. */
function stringValue(n: Node | null | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type !== "string_literal" && n.type !== "raw_string_literal") return undefined;
  const content = n.namedChildren.filter((c) => c.type === "string_content").map((c) => c.text);
  if (content.length) return content.join("");
  // Empty string, or a raw string without content nodes.
  const t = n.text;
  if (t.startsWith('r')) return t.replace(/^r#*"/, "").replace(/"#*$/, "");
  return t.slice(1, -1);
}

/** Last identifier of a path such as a::b::c, or of a plain identifier. */
function lastName(n: Node | null | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === "identifier" || n.type === "type_identifier" || n.type === "field_identifier") return n.text;
  if (n.type === "scoped_identifier" || n.type === "scoped_type_identifier") return lastName(n.childForFieldName("name"));
  if (n.type === "generic_function") return lastName(n.childForFieldName("function"));
  if (n.type === "reference_expression") return lastName(n.childForFieldName("value"));
  return undefined;
}

/** Name of the function being called: foo(), a::foo(), x.foo(). */
function calleeName(call: Node): string | undefined {
  const f = call.childForFieldName("function");
  if (!f) return undefined;
  if (f.type === "field_expression") return f.childForFieldName("field")?.text;
  return lastName(f);
}

/** Type names mentioned in a type expression, wrappers such as Vec and Option included. */
function typeNames(n: Node | null | undefined): string[] {
  if (!n) return [];
  const out: string[] = [];
  const walk = (x: Node) => {
    if (x.type === "type_identifier" && !DEPENDENCY_SKIP.has(x.text)) out.push(x.text);
    for (const c of x.namedChildren) walk(c);
  };
  walk(n);
  return out;
}

interface Attr {
  name: string; // last segment: derive, get, diesel, sea_orm, ...
  node: Node;
  /** Identifiers inside the arguments, for derive(...). */
  words: string[];
  strings: string[];
  text: string;
}

function attrOf(item: Node): Attr | undefined {
  const a = item.namedChildren.find((c) => c.type === "attribute");
  if (!a) return undefined;
  const nameNode = a.namedChildren[0];
  const name = lastName(nameNode) ?? "";
  const args = a.childForFieldName("arguments") ?? a.namedChildren.find((c) => c.type === "token_tree");
  const strings: string[] = [];
  const words: string[] = [];
  const walk = (x: Node) => {
    const s = stringValue(x);
    if (s !== undefined) strings.push(s);
    else if (x.type === "identifier") words.push(x.text);
    for (const c of x.namedChildren) walk(c);
  };
  if (args) walk(args);
  // #[table_name = "users"] keeps its value outside the arguments.
  const value = a.childForFieldName("value");
  const v = stringValue(value);
  if (v !== undefined) strings.push(v);
  return { name, node: a, words, strings, text: a.text };
}

/** Attributes written directly before an item. */
function attributesOf(item: Node): Attr[] {
  const out: Attr[] = [];
  let prev = item.previousNamedSibling;
  while (prev && (prev.type === "attribute_item" || prev.type === "line_comment" || prev.type === "block_comment")) {
    if (prev.type === "attribute_item") {
      const a = attrOf(prev);
      if (a) out.unshift(a);
    }
    prev = prev.previousNamedSibling;
  }
  return out;
}

const isTestAttr = (a: Attr) =>
  a.name === "test" || (a.name === "cfg" && a.words.includes("test") && !a.words.includes("not"));

/** Splits on commas that are not inside angle brackets, parentheses or brackets. */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    // "->" is an arrow, not a closing bracket.
    if (c === "-" && text[i + 1] === ">") {
      cur += "->";
      i++;
      continue;
    }
    if (c === "<" || c === "(" || c === "[") depth++;
    else if (c === ">" || c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// -------------------------------------------------------------- file analysis

class FileAnalysis {
  private fileNode: string | undefined;
  private typeIds = new Map<string, string>(); // type name -> TypeNode id declared in this file
  private consts = new Map<string, string>();
  private tech: Set<string>;

  constructor(
    private file: string,
    private text: string,
    private b: ModelBuilder,
  ) {
    this.tech = new Set(
      (
        [
          ["kafka", /\brdkafka\b/],
          ["rabbitmq", /\blapin\b/],
          ["nats", /\basync_nats\b/],
          ["sqs", /\baws_sdk_sqs\b|\brusoto_sqs\b/],
          ["redis", /\bredis\b/],
        ] as [string, RegExp][]
      )
        .filter(([, re]) => re.test(text))
        .map(([t]) => t),
    );
  }

  private ref(n: Node) {
    return { file: this.file, line: line(n) };
  }

  /** Name used for the file as a whole: free functions belong to it. */
  private stem(): string {
    const parts = this.file.split("/");
    const base = parts[parts.length - 1].replace(/\.rs$/, "");
    if (["mod", "lib", "main"].includes(base)) {
      const parent = parts[parts.length - 2];
      return !parent || parent === "src" ? base : parent;
    }
    return base;
  }

  /** TypeNode for free functions of this file. */
  private fileOwner(): string {
    if (this.fileNode) return this.fileNode;
    this.fileNode = this.b.id("type");
    // Qualified by folder so two files named handlers.rs are told apart.
    const parts = this.file.split("/");
    const parent = parts[parts.length - 2];
    const stem = this.stem();
    const name = parent && parent !== "src" && parent !== stem ? `${parent}::${stem}` : stem;
    this.b.types.push({ id: this.fileNode, name, ref: { file: this.file, line: 1 } });
    return this.fileNode;
  }

  private depend(owner: string | undefined, kind: DependencyKind, names: string[], at: Node): void {
    if (!owner) return;
    for (const name of names) this.b.dependency({ from: owner, to: name, kind, ref: this.ref(at) });
  }

  // ---------------------------------------------------------- items

  run(root: Node): void {
    this.collectConsts(root);
    this.declare(root);
    this.visitItems(root);
  }

  private collectConsts(root: Node): void {
    for (const n of root.descendantsOfType(["const_item", "static_item"])) {
      const name = n.childForFieldName("name")?.text;
      const value = stringValue(n.childForFieldName("value"));
      if (name && value !== undefined) this.consts.set(name, value);
    }
  }

  /** First pass: every struct, enum and trait of the file, so impl blocks can find their type. */
  private declare(node: Node): void {
    for (const item of node.namedChildren) {
      if (item.type === "mod_item") {
        if (attributesOf(item).some(isTestAttr)) continue;
        const body = item.childForFieldName("body");
        if (body) this.declare(body);
        continue;
      }
      if (!["struct_item", "enum_item", "trait_item", "union_item"].includes(item.type)) continue;
      const attrs = attributesOf(item);
      if (attrs.some(isTestAttr)) continue;
      const name = item.childForFieldName("name")?.text;
      if (!name || this.typeIds.has(name)) continue;
      this.declareType(item, name, attrs);
    }
  }

  private declareType(item: Node, name: string, attrs: Attr[]): void {
    const id = this.b.id("type");
    this.typeIds.set(name, id);

    let kind: Component["kind"] | undefined;
    const derives = attrs.filter((a) => a.name === "derive").flatMap((a) => a.words);
    if (derives.some((d) => ENTITY_DERIVES.has(d))) kind = "entity";
    else if (/Service$/.test(name)) kind = "service";
    else if (/(Repository|Repo|Store|Dao)$/.test(name)) kind = "repository";
    else if (/(Controller|Handlers?)$/.test(name)) kind = "controller";

    // Tables named by attributes: diesel(table_name = users), sea_orm(table_name = "users"), table_name = "users".
    let table: string | undefined;
    for (const a of attrs) {
      if (!["diesel", "sea_orm", "table_name", "sqlx"].includes(a.name)) continue;
      const m = /table_name\s*=\s*(?:"([^"]+)"|([A-Za-z_]\w*))/.exec(a.text);
      if (m) table = m[1] ?? m[2];
    }
    if (table) kind = "entity";

    let componentId: string | undefined;
    if (kind) {
      componentId = this.b.id("cmp");
      this.b.components.push({ id: componentId, name, kind, language: "rust", ref: this.ref(item) });
    }
    if (table) {
      this.b.dataAccess.push({
        id: this.b.id("data"),
        kind: "jpa-entity",
        target: table,
        operation: "unknown",
        owner: id,
        ref: this.ref(item),
      });
    }
    this.b.types.push({ id, name, ref: this.ref(item), componentId });

    // Fields and variants are dependencies. Supertraits extend.
    if (item.type === "trait_item") {
      const bounds = item.childForFieldName("bounds");
      this.depend(id, "extends", typeNames(bounds), item);
    }
    const body = item.childForFieldName("body");
    if (body) this.depend(id, "field", typeNames(body), item);
  }

  private visitItems(node: Node): void {
    for (const item of node.namedChildren) {
      switch (item.type) {
        case "mod_item": {
          if (attributesOf(item).some(isTestAttr)) break;
          const body = item.childForFieldName("body");
          if (body) this.visitItems(body);
          break;
        }
        case "impl_item":
          this.impl(item);
          break;
        case "function_item":
          {
            const owner = this.fileOwner();
            this.fn(item, owner, this.b.types.find((t) => t.id === owner)?.name ?? this.stem());
          }
          break;
        case "macro_invocation":
          this.itemMacro(item);
          break;
        case "expression_statement": {
          const m = item.namedChildren.find((c) => c.type === "macro_invocation");
          if (m) this.itemMacro(m);
          break;
        }
        default:
      }
    }
  }

  private ownerOfType(name: string, at: Node): string {
    const local = this.typeIds.get(name);
    if (local) return local;
    const known = this.b.types.find((t) => t.name === name);
    if (known) return known.id;
    const id = this.b.id("type");
    this.typeIds.set(name, id);
    this.b.types.push({ id, name, ref: this.ref(at) });
    return id;
  }

  private impl(item: Node): void {
    const typeNode = item.childForFieldName("type");
    const names = typeNames(typeNode);
    const typeName = names[0] ?? lastName(typeNode);
    if (!typeName) return;
    const owner = this.ownerOfType(typeName, item);
    const trait = item.childForFieldName("trait");
    if (trait) this.depend(owner, "implements", typeNames(trait), trait);
    const body = item.childForFieldName("body");
    if (!body) return;
    for (const m of body.namedChildren) {
      if (m.type === "function_item") this.fn(m, owner, typeName);
    }
  }

  // ---------------------------------------------------------- functions

  private fn(node: Node, owner: string, controller: string): void {
    const attrs = attributesOf(node);
    if (attrs.some(isTestAttr)) return;
    const name = node.childForFieldName("name")?.text;
    if (!name) return;
    this.b.functions.push({ name, owner, file: this.file });

    // Signature types.
    this.depend(owner, "signature", typeNames(node.childForFieldName("parameters")), node);
    this.depend(owner, "signature", typeNames(node.childForFieldName("return_type")), node);

    // Routes declared by an attribute: #[get("/x")], #[actix_web::post("/x")], #[route("/x", method = "GET")].
    for (const a of attrs) {
      const method = HTTP_METHODS[a.name];
      if (method && a.strings.length) {
        this.addAttributeEndpoint(method, a.strings[0], name, owner, controller, node);
      } else if (a.name === "route" && a.strings.length) {
        const methods = a.strings.slice(1).filter((s) => HTTP_METHODS[s.toLowerCase()]);
        for (const m of methods.length ? methods : ["ANY"]) {
          this.addAttributeEndpoint(m.toUpperCase(), a.strings[0], name, owner, controller, node);
        }
      }
    }

    const body = node.childForFieldName("body");
    if (body) this.scan(body, owner);
  }

  private addAttributeEndpoint(
    method: string,
    path: string,
    handler: string,
    owner: string,
    controller: string,
    at: Node,
  ): void {
    const ep: Endpoint = {
      id: this.b.id("ep"),
      method,
      path: joinPath(path),
      handler,
      controller,
      owner,
      ref: this.ref(at),
    };
    this.b.endpoints.push(ep);
    this.b.attributeEndpoints.push(ep);
    this.markController(owner, controller, at);
  }

  private markedControllers = new Set<string>();
  private markController(owner: string, name: string, at: Node): void {
    if (this.markedControllers.has(owner)) return;
    this.markedControllers.add(owner);
    const t = this.b.types.find((x) => x.id === owner);
    if (!t || t.componentId) return;
    const id = this.b.id("cmp");
    this.b.components.push({ id, name, kind: "controller", language: "rust", ref: this.ref(at) });
    t.componentId = id;
  }

  // ---------------------------------------------------------- bodies

  /** Walks a function body for SQL, routes, messaging and references to other types. */
  private scan(root: Node, owner: string): void {
    const visit = (n: Node) => {
      switch (n.type) {
        case "string_literal":
        case "raw_string_literal": {
          const s = stringValue(n);
          if (s) this.sql(s, owner, n);
          break;
        }
        case "call_expression":
          this.call(n, owner);
          break;
        case "struct_expression":
          this.depend(owner, "creates", typeNames(n.childForFieldName("name")), n);
          break;
        case "let_declaration":
          this.depend(owner, "local", typeNames(n.childForFieldName("type")), n);
          break;
        case "scoped_identifier":
          this.scopedUse(n, owner);
          break;
        case "generic_type":
        case "generic_function":
          break;
        default:
      }
      for (const c of n.namedChildren) visit(c);
    };
    visit(root);
  }

  private sql(text: string, owner: string, at: Node): void {
    for (const a of sqlAccesses(text)) {
      this.b.dataAccess.push({
        id: this.b.id("data"),
        kind: a.kind,
        target: a.target,
        operation: a.operation,
        owner,
        ref: this.ref(at),
      });
    }
  }

  /** Order::new(), Config::default(), orders::create(): a call or constant on another type or module. */
  private scopedUse(n: Node, owner: string): void {
    const path = n.childForFieldName("path");
    const qualifier = lastName(path);
    if (!qualifier) return;
    // diesel: users::table is the table itself.
    if (n.childForFieldName("name")?.text === "table" && /^[a-z_]/.test(qualifier)) {
      this.dieselTable(qualifier, owner, n);
      return;
    }
    // Module paths (orders::create) are not tracked, only types (Order::new).
    if (/^[A-Z]/.test(qualifier)) this.depend(owner, "static-call", [qualifier], n);
  }

  private dieselTable(table: string, owner: string, at: Node): void {
    // Writes go through diesel::insert_into(users::table), update(...) or delete(...).
    let op: "read" | "write" = "read";
    for (let p = at.parent; p; p = p.parent) {
      if (p.type === "call_expression") {
        const name = calleeName(p);
        if (name && ["insert_into", "update", "delete", "replace_into"].includes(name)) {
          op = "write";
          break;
        }
      }
      if (p.type === "function_item") break;
    }
    this.b.dataAccess.push({
      id: this.b.id("data"),
      kind: "sql",
      target: table,
      operation: op,
      owner,
      ref: this.ref(at),
    });
  }

  // ---------------------------------------------------------- calls

  private call(n: Node, owner: string): void {
    const name = calleeName(n);
    if (!name) return;
    const args = n.childForFieldName("arguments");
    const argNodes = args?.namedChildren ?? [];

    // Routes: .route("/p", ...), .service(handler), .mount("/p", routes![...]).
    if (name === "route") this.routeCall(n, argNodes, owner);
    else if (name === "service") this.serviceCall(n, argNodes);
    else if (name === "mount") this.mountCall(n, argNodes);
    else if (name === "resource" || name === "to") this.resourceCall(n, name, argNodes, owner);

    this.messaging(n, name, argNodes, owner);
  }

  // Method router: get(h), post(h), web::get().to(h), get(a).post(b)
  private methodHandlers(expr: Node): { method: string; handler: string }[] {
    const out: { method: string; handler: string }[] = [];
    const visit = (x: Node) => {
      if (x.type === "call_expression") {
        const cn = calleeName(x);
        const args = x.childForFieldName("arguments")?.namedChildren ?? [];
        if (cn && HTTP_METHODS[cn] && this.isRouterMethod(x)) {
          // axum style: get(handler). actix style has no argument here and uses .to(handler).
          if (args.length) out.push({ method: HTTP_METHODS[cn], handler: this.handlerName(args[0]) });
        } else if (cn === "to") {
          const recv = x.childForFieldName("function")?.childForFieldName("value");
          const rn = recv?.type === "call_expression" ? calleeName(recv) : undefined;
          if (rn && HTTP_METHODS[rn] && args.length) {
            out.push({ method: HTTP_METHODS[rn], handler: this.handlerName(args[0]) });
          } else if (args.length) {
            out.push({ method: "ANY", handler: this.handlerName(args[0]) });
          }
        }
      }
      for (const c of x.namedChildren) visit(c);
    };
    visit(expr);
    return out;
  }

  /** get(...) as a free function or web::get(), not a map.get(key) style method call. */
  private isRouterMethod(call: Node): boolean {
    const f = call.childForFieldName("function");
    if (!f) return false;
    if (f.type === "identifier" || f.type === "scoped_identifier") return true;
    // axum chains: get(a).post(b). A method on the result of another router method is a router method.
    if (f.type === "field_expression") {
      const recv = f.childForFieldName("value");
      return recv?.type === "call_expression" && !!HTTP_METHODS[calleeName(recv) ?? ""] && this.isRouterMethod(recv);
    }
    return false;
  }

  private handlerName(arg: Node): string {
    return lastName(arg) ?? (arg.type === "closure_expression" ? "<closure>" : "<handler>");
  }

  /** Prefixes added by web::scope("/p") on the receiver chain, and by axum nest("/p", ...) around this call. */
  private prefixOf(call: Node, includeReceiver: boolean): string {
    const prefixes: string[] = [];
    // Receiver chain: web::scope("/api").service(a).service(b)
    if (includeReceiver) {
      let cur: Node | null | undefined = call.childForFieldName("function");
      while (cur) {
        if (cur.type === "field_expression") cur = cur.childForFieldName("value");
        else if (cur.type === "call_expression") {
          if (calleeName(cur) === "scope") {
            const s = stringValue(cur.childForFieldName("arguments")?.namedChildren[0]);
            if (s !== undefined) prefixes.unshift(s);
          }
          cur = cur.childForFieldName("function");
        } else break;
      }
    }
    // Enclosing calls: x.service(web::scope("/api").route(...)) and r.nest("/admin", Router::new().route(...))
    for (let p: Node | null = call.parent; p; p = p.parent) {
      if (p.type !== "call_expression") continue;
      const cn = calleeName(p);
      const args = p.childForFieldName("arguments")?.namedChildren ?? [];
      if (cn === "nest" && args.length >= 2) {
        const s = stringValue(args[0]);
        if (s !== undefined && args[1].startIndex <= call.startIndex && call.endIndex <= args[1].endIndex) prefixes.unshift(s);
      }
      if (cn === "service" || cn === "configure") {
        // The scope in the receiver chain of an enclosing .service() applies to what is inside its arguments,
        // not to a call that is part of its receiver chain.
        const inArgs = args.some((a) => a.startIndex <= call.startIndex && call.endIndex <= a.endIndex);
        const outer = inArgs ? this.prefixOfReceiver(p) : "";
        if (outer) prefixes.unshift(outer);
      }
    }
    return joinPath(...prefixes);
  }

  private prefixOfReceiver(call: Node): string {
    const prefixes: string[] = [];
    let cur: Node | null | undefined = call.childForFieldName("function");
    while (cur) {
      if (cur.type === "field_expression") cur = cur.childForFieldName("value");
      else if (cur.type === "call_expression") {
        if (calleeName(cur) === "scope") {
          const s = stringValue(cur.childForFieldName("arguments")?.namedChildren[0]);
          if (s !== undefined) prefixes.unshift(s);
        }
        cur = cur.childForFieldName("function");
      } else break;
    }
    return prefixes.length ? joinPath(...prefixes) : "";
  }

  private routeCall(n: Node, args: Node[], owner: string): void {
    const file = this.file;
    const at = this.ref(n);
    const prefix = this.prefixOf(n, true);
    let path: string | undefined;
    let handlers: { method: string; handler: string }[] = [];

    if (args.length >= 2 && stringValue(args[0]) !== undefined) {
      // axum .route("/p", get(h)) and actix cfg.route("/p", web::get().to(h))
      path = stringValue(args[0]);
      handlers = this.methodHandlers(args[1]);
    } else if (args.length === 1) {
      // actix web::resource("/p").route(web::get().to(h))
      path = this.resourcePath(n);
      handlers = this.methodHandlers(args[0]);
    }
    if (path === undefined) return;
    for (const h of handlers) this.registerRoute(h.method, joinPath(prefix, path), h.handler, file, at, owner);
  }

  /** web::resource("/p") somewhere on the receiver chain of this call. */
  private resourcePath(call: Node): string | undefined {
    let cur: Node | null | undefined = call.childForFieldName("function");
    while (cur) {
      if (cur.type === "field_expression") cur = cur.childForFieldName("value");
      else if (cur.type === "call_expression") {
        if (calleeName(cur) === "resource") return stringValue(cur.childForFieldName("arguments")?.namedChildren[0]);
        cur = cur.childForFieldName("function");
      } else break;
    }
    return undefined;
  }

  /** web::resource("/p").to(h) with no .route(...) */
  private resourceCall(n: Node, name: string, args: Node[], owner: string): void {
    if (name !== "to") return;
    const path = this.resourcePath(n);
    if (path === undefined || !args.length) return;
    // .route(web::get().to(h)) already handled by routeCall: only a direct .to on the resource lands here.
    const recv = n.childForFieldName("function")?.childForFieldName("value");
    if (recv?.type !== "call_expression" || calleeName(recv) !== "resource") return;
    this.registerRoute("ANY", joinPath(this.prefixOf(n, true), path), this.handlerName(args[0]), this.file, this.ref(n), owner);
  }

  /** .service(handler) with a scope: adds the prefix to a handler whose path came from an attribute. */
  private serviceCall(n: Node, args: Node[]): void {
    if (!args.length) return;
    const arg = args[0];
    if (arg.type !== "identifier" && arg.type !== "scoped_identifier") return;
    const handler = lastName(arg)!;
    const prefix = this.prefixOf(n, true);
    if (!prefix || prefix === "/") return;
    this.b.deferred.push(() => this.addPrefix(handler, prefix));
  }

  /** rocket: .mount("/api", routes![a, b]) */
  private mountCall(n: Node, args: Node[]): void {
    if (args.length < 2) return;
    const base = stringValue(args[0]);
    const macro = args[1];
    if (base === undefined || macro.type !== "macro_invocation") return;
    const prefix = joinPath(this.prefixOf(n, false), base);
    if (prefix === "/") return;
    const tree = macro.namedChildren.find((c) => c.type === "token_tree");
    if (!tree) return;
    // Handler names are the last identifier of each comma separated path.
    const names: string[] = [];
    let last: string | undefined;
    for (const c of tree.children) {
      if (c.type === "identifier") last = c.text;
      else if (c.type === ",") {
        if (last) names.push(last);
        last = undefined;
      }
    }
    if (last) names.push(last);
    for (const h of names) this.b.deferred.push(() => this.addPrefix(h, prefix));
  }

  private addPrefix(handler: string, prefix: string): void {
    const candidates = this.b.attributeEndpoints.filter((e) => e.handler === handler);
    // Prefer the handler in this file, then a handler name that is unique across files.
    const here = candidates.filter((e) => e.ref.file === this.file);
    const targets = here.length ? here : candidates.length === 1 ? candidates : [];
    for (const e of targets) {
      if (e.path.startsWith(prefix + "/") || e.path === prefix) continue;
      e.path = joinPath(prefix, e.path);
    }
  }

  /** A route registered in code. The handler may live in another file, so the owner is found after all files are read. */
  private registerRoute(method: string, path: string, handler: string, file: string, ref: { file: string; line: number }, fallbackOwner: string): void {
    this.b.deferred.push(() => {
      const candidates = this.b.functions.filter((f) => f.name === handler);
      const same = candidates.filter((f) => f.file === file);
      const pick = same[0] ?? (candidates.length === 1 ? candidates[0] : undefined);
      this.b.endpoints.push({
        id: this.b.id("ep"),
        method,
        path,
        handler,
        controller: pick ? this.b.types.find((t) => t.id === pick.owner)?.name : undefined,
        owner: pick?.owner ?? fallbackOwner,
        ref,
      });
    });
  }

  // ---------------------------------------------------------- messaging

  private destination(n: Node | undefined): string | undefined {
    if (!n) return undefined;
    const s = stringValue(n);
    if (s !== undefined) return s || undefined;
    const id = lastName(n);
    return id ? this.consts.get(id) : undefined;
  }

  private message(role: "consumer" | "producer", technology: string, destination: string | undefined, owner: string, at: Node): void {
    if (!destination) return;
    this.b.messaging.push({
      id: this.b.id("msg"),
      role,
      technology,
      destination,
      owner,
      ref: this.ref(at),
    });
  }

  private messaging(n: Node, name: string, args: Node[], owner: string): void {
    if (!this.tech.size) return;
    const f = n.childForFieldName("function");
    const isMethod = f?.type === "field_expression";
    const qualifier = f?.type === "scoped_identifier" ? lastName(f.childForFieldName("path")) : undefined;

    if (this.tech.has("kafka")) {
      if (isMethod && name === "subscribe") {
        for (const s of args[0]?.descendantsOfType(["string_literal"]) ?? []) {
          this.message("consumer", "kafka", this.destination(s), owner, n);
        }
        if (args[0]?.type === "reference_expression" || args[0]?.type === "identifier") {
          this.message("consumer", "kafka", this.destination(args[0]), owner, n);
        }
      }
      if (name === "to" && (qualifier === "FutureRecord" || qualifier === "BaseRecord")) {
        this.message("producer", "kafka", this.destination(args[0]), owner, n);
      }
    }
    if (this.tech.has("rabbitmq") && isMethod) {
      if (name === "basic_consume") this.message("consumer", "rabbitmq", this.destination(args[0]), owner, n);
      if (name === "basic_publish") {
        // basic_publish(exchange, routing_key, ...): the routing key names the destination unless it is empty.
        this.message("producer", "rabbitmq", this.destination(args[1]) ?? this.destination(args[0]), owner, n);
      }
    }
    if (this.tech.has("nats") && isMethod) {
      if (name === "subscribe" || name === "queue_subscribe") this.message("consumer", "nats", this.destination(args[0]), owner, n);
      if (name === "publish" || name === "request") this.message("producer", "nats", this.destination(args[0]), owner, n);
    }
    if (this.tech.has("redis") && isMethod && !this.tech.has("kafka") && !this.tech.has("nats")) {
      if (name === "subscribe" || name === "psubscribe") this.message("consumer", "redis", this.destination(args[0]), owner, n);
      if (name === "publish") this.message("producer", "redis", this.destination(args[0]), owner, n);
    }
    if (this.tech.has("sqs") && isMethod && name === "queue_url") {
      // client.receive_message().queue_url(url) or client.send_message().queue_url(url)
      const chain = n.text;
      if (/\breceive_message\b/.test(chain)) this.message("consumer", "sqs", this.destination(args[0]), owner, n);
      else if (/\bsend_message(_batch)?\b/.test(chain)) this.message("producer", "sqs", this.destination(args[0]), owner, n);
    }
  }

  // ---------------------------------------------------------- diesel schema macros

  private itemMacro(n: Node): void {
    const name = lastName(n.childForFieldName("macro"));
    const tree = n.namedChildren.find((c) => c.type === "token_tree");
    if (!tree) return;
    if (name === "table") this.dieselTableMacro(n, tree.text);
    else if (name === "joinable") this.dieselJoinable(tree.text);
  }

  /** table! { users (id) { id -> Int4, name -> Varchar, email -> Nullable<Text>, } } */
  private dieselTableMacro(at: Node, body: string): void {
    const inner = body.replace(/^\{|\}$/g, "").replace(/\buse\s+[^;]+;/g, "").trim();
    const m = /^(?:#\[[^\]]*\]\s*)*([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{([\s\S]*)\}\s*$/.exec(inner);
    if (!m) return;
    const [, table, keyList, columns] = m;
    const primaryKey = keyList.split(",").map((s) => s.trim()).filter(Boolean);
    const cols = splitTopLevel(columns)
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const cm = /^(?:#\[[^\]]*\]\s*)*([A-Za-z_]\w*)\s*->\s*([\s\S]+)$/.exec(c);
        if (!cm) return undefined;
        const type = cm[2].replace(/\s+/g, "");
        return {
          name: cm[1],
          type,
          primaryKey: primaryKey.includes(cm[1]),
          nullable: type.startsWith("Nullable<"),
        };
      })
      .filter((c): c is NonNullable<typeof c> => !!c);
    this.b.schemaTable({
      name: table,
      columns: cols,
      primaryKey,
      foreignKeys: [],
      indexes: [],
      ref: this.ref(at),
    });
  }

  /** joinable!(posts -> users (user_id)); */
  private dieselJoinable(body: string): void {
    const m = /\(\s*([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\(\s*([A-Za-z_]\w*)\s*\)\s*\)/.exec(body);
    if (!m) return;
    const [, child, parent, column] = m;
    this.b.deferred.push(() => {
      const t = this.b.schemaTables.find((x) => x.name.toLowerCase() === child.toLowerCase());
      if (t) this.b.foreignKey(t, { columns: [column], refTable: parent, refColumns: [] });
    });
  }
}

export const rustAnalyzer: Analyzer = {
  language: "rust",
  extensions: [".rs"],

  async analyze(file, b) {
    const parser = await getParser();
    const tree = parser.parse(file.text);
    if (!tree) return;
    try {
      new FileAnalysis(file.relPath, file.text, b).run(tree.rootNode);
    } finally {
      tree.delete();
    }
  },
};
