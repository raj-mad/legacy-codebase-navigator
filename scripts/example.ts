import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { renderArchitecture } from "../src/generate/architecture.js";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const exampleDir = path.join(root, "test", "fixtures", "legacy-shop");
export const START = "<!-- architecture-example:start -->";
export const END = "<!-- architecture-example:end -->";

/** The text of one "## Title" section of a report, without the heading. */
export function section(report: string, title: string): string {
  const parts = report.split(/^## /m).slice(1);
  const hit = parts.find((p) => p.startsWith(title + "\n"));
  if (!hit) throw new Error(`Section not found: ${title}`);
  return hit.slice(title.length + 1).trim();
}

/** Scans the example monolith and builds the committed report and the README block. */
export async function buildExample(): Promise<{ report: string; readmeBlock: string }> {
  const report = renderArchitecture(await scanCodebase(exampleDir));
  const readmeBlock = [
    START,
    "### Legacy structure",
    "",
    section(report, "Current structure"),
    "",
    "### Suggested target architecture",
    "",
    section(report, "Proposed service map"),
    "",
    "### Suggested migration order",
    "",
    section(report, "Suggested migration order"),
    "",
    "The full report, with data ownership and communication suggestions, is in [`test/fixtures/legacy-shop/ARCHITECTURE.md`](test/fixtures/legacy-shop/ARCHITECTURE.md).",
    END,
  ].join("\n");
  return { report, readmeBlock };
}

export function replaceBlock(readme: string, block: string): string {
  const a = readme.indexOf(START);
  const b = readme.indexOf(END);
  if (a < 0 || b < 0) throw new Error("README markers not found");
  return readme.slice(0, a) + block + readme.slice(b + END.length);
}
