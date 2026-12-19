import type {
  CodebaseModel,
  Component,
  DataAccess,
  Endpoint,
  MessagingLink,
} from "./types.js";

/** Collects findings from analyzers and assigns stable ids. */
export class ModelBuilder {
  components: Component[] = [];
  endpoints: Endpoint[] = [];
  dataAccess: DataAccess[] = [];
  messaging: MessagingLink[] = [];
  private counter = 0;

  id(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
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
    };
  }
}
