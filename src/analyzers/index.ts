import type { Analyzer } from "./analyzer.js";
import type { Language } from "../types.js";
import { javaAnalyzer } from "./java.js";
import { rustAnalyzer } from "./rust.js";
import { sqlAnalyzer, SQL_EXTENSIONS } from "./sql/index.js";

export const analyzers: Analyzer[] = [javaAnalyzer, rustAnalyzer, sqlAnalyzer];

/** Extensions we count for the language summary even without an analyzer. */
export const extensionLanguages: Record<string, Language> = {
  ".java": "java",
  ".cs": "csharp",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".go": "go",
  ".rs": "rust",
  ".py": "python",
  ...Object.fromEntries(SQL_EXTENSIONS.map((e) => [e, "sql" as Language])),
};

export function analyzerFor(ext: string): Analyzer | undefined {
  return analyzers.find((a) => a.extensions.includes(ext));
}
