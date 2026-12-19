import type { Analyzer } from "./analyzer.js";
import type { Language } from "../types.js";
import { javaAnalyzer } from "./java.js";

export const analyzers: Analyzer[] = [javaAnalyzer];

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
};

export function analyzerFor(ext: string): Analyzer | undefined {
  return analyzers.find((a) => a.extensions.includes(ext));
}
