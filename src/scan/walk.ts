import { promises as fs } from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([
  ".git", "node_modules", "target", "build", "bin", "obj",
  "dist", ".idea", ".gradle", ".navigator", "vendor",
]);
const MAX_FILE_BYTES = 1_000_000;

export interface WalkedFile {
  abs: string;
  rel: string; // forward slashes
  ext: string;
}

export async function* walk(root: string, dir = root): AsyncGenerator<WalkedFile> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  // Sorted so results do not depend on the filesystem's listing order.
  entries.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walk(root, abs);
    } else if (entry.isFile()) {
      const stat = await fs.stat(abs);
      if (stat.size > MAX_FILE_BYTES) continue;
      yield {
        abs,
        rel: path.relative(root, abs).split(path.sep).join("/"),
        ext: path.extname(entry.name).toLowerCase(),
      };
    }
  }
}
