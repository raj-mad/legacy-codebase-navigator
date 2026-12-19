import { promises as fs } from "node:fs";
import path from "node:path";
import { buildExample, exampleDir, replaceBlock, root } from "./example.js";

const { report, readmeBlock } = await buildExample();
await fs.writeFile(path.join(exampleDir, "ARCHITECTURE.md"), report + "\n");

const readmePath = path.join(root, "README.md");
const readme = (await fs.readFile(readmePath, "utf8")).replace(/\r\n/g, "\n");
await fs.writeFile(readmePath, replaceBlock(readme, readmeBlock));
console.log("Updated test/fixtures/legacy-shop/ARCHITECTURE.md and the README example.");
