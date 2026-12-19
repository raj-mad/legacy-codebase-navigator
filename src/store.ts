import { promises as fs } from "node:fs";
import path from "node:path";
import { scanCodebase } from "./scan/scan.js";
import { MODEL_VERSION, type CodebaseModel } from "./types.js";

const cache = new Map<string, CodebaseModel>();

/** Returns the cached model, then .navigator/model.json, then scans. */
export async function getModel(rootInput: string, rescan = false): Promise<CodebaseModel> {
  const root = path.resolve(rootInput);
  if (!rescan) {
    const hit = cache.get(root);
    if (hit) return hit;
    try {
      const saved = JSON.parse(
        await fs.readFile(path.join(root, ".navigator", "model.json"), "utf8"),
      ) as CodebaseModel;
      // A model saved by an older version lacks newer data, such as SQL schema. Scan again.
      if (saved.modelVersion === MODEL_VERSION) {
        saved.types ??= [];
        saved.dependencies ??= [];
        cache.set(root, saved);
        return saved;
      }
    } catch {
      // no saved model yet, fall through to a fresh scan
    }
  }
  const model = await scanCodebase(root);
  cache.set(root, model);
  return model;
}
