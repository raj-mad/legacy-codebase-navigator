import type { Language } from "../types.js";
import type { ModelBuilder } from "../model.js";

export interface SourceFile {
  relPath: string;
  text: string;
}

/**
 * One analyzer per language family. To add a language, implement this
 * interface and register it in analyzers/index.ts.
 */
export interface Analyzer {
  language: Language;
  extensions: string[];
  /** May be async so parser-backed analyzers can load grammars lazily. */
  analyze(file: SourceFile, builder: ModelBuilder): void | Promise<void>;
}
