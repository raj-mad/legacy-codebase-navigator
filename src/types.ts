export type Language =
  | "java"
  | "csharp"
  | "typescript"
  | "javascript"
  | "go"
  | "rust"
  | "python"
  | "unknown";

export interface SourceRef {
  file: string; // path relative to the scanned root, forward slashes
  line: number; // 1-based
}

export interface Component {
  id: string;
  name: string;
  kind: "controller" | "service" | "repository" | "entity" | "other";
  language: Language;
  ref: SourceRef;
}

/** Every class, interface, enum or record, annotated or not. Nodes of the dependency graph. */
export interface TypeNode {
  id: string;
  name: string; // qualified by outer classes, for example Outer.Inner
  ref: SourceRef;
  componentId?: string; // set when the type is also a recognised component
}

export type DependencyKind =
  | "field"
  | "constructor"
  | "signature"
  | "local"
  | "creates"
  | "static-call"
  | "extends"
  | "implements"
  | "generic"
  | "contains";

/** A reference from one type to another type name. Resolved against `types` when clustering. */
export interface Dependency {
  from: string; // TypeNode id
  to: string; // simple type name as written in source
  toId?: string; // TypeNode id when already known, for example nested types
  kind: DependencyKind;
  ref: SourceRef;
}

export interface Endpoint {
  id: string;
  method: string; // GET, POST, ... or ANY
  path: string;
  handler: string;
  controller?: string;
  owner?: string; // TypeNode id
  ref: SourceRef;
}

export interface DataAccess {
  id: string;
  kind: "jpa-entity" | "sql" | "stored-procedure";
  target: string; // table, entity or procedure name
  operation: "read" | "write" | "call" | "unknown";
  owner?: string; // TypeNode id
  ref: SourceRef;
}

export interface MessagingLink {
  id: string;
  role: "consumer" | "producer";
  technology: string; // jms, kafka, rabbitmq, sqs, ...
  destination: string; // queue, topic or exchange
  owner?: string; // TypeNode id
  ref: SourceRef;
}

export interface CodebaseModel {
  root: string;
  scannedAt: string;
  fileCount: number;
  languages: Record<string, number>; // language -> file count
  components: Component[];
  endpoints: Endpoint[];
  dataAccess: DataAccess[];
  messaging: MessagingLink[];
  /** Absent in models saved by older versions. */
  types: TypeNode[];
  dependencies: Dependency[];
}
