export type Language =
  | "java"
  | "csharp"
  | "typescript"
  | "javascript"
  | "go"
  | "rust"
  | "python"
  | "sql"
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
  /** Set when the access comes from a stored procedure or view the code calls, not from the code itself. */
  via?: string;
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

export interface SchemaColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  nullable: boolean;
}

export interface ForeignKey {
  name?: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface SchemaIndex {
  name: string;
  columns: string[];
  unique: boolean;
}

/** A table defined in a DDL file (CREATE TABLE and later ALTER TABLE or CREATE INDEX). */
export interface SchemaTable {
  id: string;
  name: string;
  schema?: string;
  columns: SchemaColumn[];
  primaryKey: string[];
  foreignKeys: ForeignKey[];
  indexes: SchemaIndex[];
  ref: SourceRef;
}

/** A stored procedure, function, trigger, view or package body found in SQL files. */
export interface Routine {
  id: string;
  name: string;
  schema?: string;
  kind: "procedure" | "function" | "trigger" | "view" | "package";
  reads: string[]; // table names
  writes: string[];
  calls: string[]; // other routines
  /** Plain "name(...);" statements. Resolved against known routines after the scan, then merged into calls. */
  bareCalls?: string[];
  /** For triggers, the table they fire on. */
  table?: string;
  /** True when the body builds SQL at run time, so reads and writes may be incomplete. */
  dynamicSql: boolean;
  ref: SourceRef;
}

/** Bump when the model gains data, so a model saved by an older version is scanned again instead of reused. */
export const MODEL_VERSION = 2;

export interface CodebaseModel {
  /** Absent in models saved by older versions. */
  modelVersion?: number;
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
  /** Absent in models saved by older versions. */
  schemaTables?: SchemaTable[];
  routines?: Routine[];
}
