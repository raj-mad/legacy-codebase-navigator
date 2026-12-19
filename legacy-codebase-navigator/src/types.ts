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

export interface Endpoint {
  id: string;
  method: string; // GET, POST, ... or ANY
  path: string;
  handler: string;
  controller?: string;
  ref: SourceRef;
}

export interface DataAccess {
  id: string;
  kind: "jpa-entity" | "sql" | "stored-procedure";
  target: string; // table, entity or procedure name
  operation: "read" | "write" | "call" | "unknown";
  ref: SourceRef;
}

export interface MessagingLink {
  id: string;
  role: "consumer" | "producer";
  technology: string; // jms, kafka, rabbitmq, sqs, ...
  destination: string; // queue, topic or exchange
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
}
