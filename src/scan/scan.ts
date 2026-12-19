import { promises as fs } from "node:fs";
import path from "node:path";
import { ModelBuilder } from "../model.js";
import { analyzerFor, extensionLanguages } from "../analyzers/index.js";
import type { CodebaseModel } from "../types.js";
import { walk } from "./walk.js";
import { resolveEntityTables, resolveRoutines } from "./resolve.js";

export interface ScanOptions {
  /** Scan test sources (src/test and similar). Off by default so tests do not shape the boundaries. */
  includeTests?: boolean;
}

const TEST_PATH = /(^|\/)src\/(test|testFixtures|integrationTest|it)\/|(^|\/)(tests|benches)\/.+\.rs$/;

export async function scanCodebase(
  rootInput: string,
  options: ScanOptions = {},
): Promise<CodebaseModel> {
  const root = path.resolve(rootInput);
  const stat = await fs.stat(root).catch(() => undefined);
  if (!stat?.isDirectory()) throw new Error(`Not a directory: ${root}`);

  const builder = new ModelBuilder();
  const languages: Record<string, number> = {};
  let fileCount = 0;

  for await (const f of walk(root)) {
    const lang = extensionLanguages[f.ext];
    if (!lang) continue;
    if (!options.includeTests && TEST_PATH.test(f.rel)) continue;
    fileCount += 1;
    languages[lang] = (languages[lang] ?? 0) + 1;

    const analyzer = analyzerFor(f.ext);
    if (!analyzer) continue;
    const text = await fs.readFile(f.abs, "utf8");
    await analyzer.analyze({ relPath: f.rel, text }, builder);
  }

  const model = builder.build(root, fileCount, languages);
  resolveEntityTables(model);
  resolveRoutines(model);
  await persist(model);
  return model;
}

async function persist(model: CodebaseModel): Promise<void> {
  const dir = path.join(model.root, ".navigator");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "model.json"), JSON.stringify(model, null, 2));
}
