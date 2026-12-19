import type {
  CodebaseModel,
  Component,
  DataAccess,
  Dependency,
  Endpoint,
  MessagingLink,
  TypeNode,
} from "./types.js";

/** Collects findings from analyzers and assigns stable ids. */
export class ModelBuilder {
  components: Component[] = [];
  endpoints: Endpoint[] = [];
  dataAccess: DataAccess[] = [];
  messaging: MessagingLink[] = [];
  types: TypeNode[] = [];
  dependencies: Dependency[] = [];
  private depKeys = new Set<string>();
  private counter = 0;

  id(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
  }

  /** Records a dependency once per (from, to, kind). */
  dependency(d: Dependency): void {
    if (!d.from || !d.to) return;
    const key = `${d.from}|${d.to}|${d.kind}`;
    if (this.depKeys.has(key)) return;
    this.depKeys.add(key);
    this.dependencies.push(d);
  }

  build(
    root: string,
    fileCount: number,
    languages: Record<string, number>,
  ): CodebaseModel {
    return {
      root,
      scannedAt: new Date().toISOString(),
      fileCount,
      languages,
      components: this.components,
      endpoints: this.endpoints,
      dataAccess: this.dataAccess,
      messaging: this.messaging,
      types: this.types,
      dependencies: this.dependencies,
    };
  }
}
