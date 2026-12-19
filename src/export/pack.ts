import { promises as fs } from "node:fs";
import path from "node:path";
import type { CodebaseModel } from "../types.js";
import { renderArchitecture } from "../generate/architecture.js";
import { renderSchema } from "../generate/schema.js";
import { groupByModule } from "../generate/modules.js";
import { renderBoundaries, renderRequirements } from "../generate/requirements.js";
import { buildStories, renderStories } from "../generate/stories.js";
import { commitOnNewBranch } from "./git.js";

export interface PackOptions {
  /** Folder for the documents, relative to the scanned root. Default docs/modernization. */
  outputDir?: string;
  /** Create this local git branch and commit the pack on it. Never pushes. */
  branch?: string;
}

export interface PackResult {
  root: string;
  outputDir: string;
  files: string[]; // relative to root, forward slashes
  branch?: string;
  commit?: string;
}

const DEFAULT_DIR = "docs/modernization";

export const JIRA_HEADER = ["Issue Type", "Summary", "Description", "Epic Name", "Epic Link", "Labels"];

/** RFC 4180 CSV: quote cells that contain commas, quotes or line breaks. */
export function toCsv(rows: string[][]): string {
  const cell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return rows.map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "module";

function jiraRows(model: CodebaseModel): string[][] {
  const rows: string[][] = [JIRA_HEADER];
  for (const e of buildStories(model)) {
    const label = `legacy-migration ${slug(e.module)}`;
    rows.push(["Epic", e.title, `Generated from static analysis of the ${e.module} module. Review before planning.`, e.module, "", label]);
    for (const s of e.stories) {
      rows.push(["Story", s.title, s.lines.join("\n"), "", e.module, label]);
    }
  }
  return rows;
}

function readme(modules: string[], hasSchema: boolean): string {
  return [
    "# Modernization pack",
    "",
    "Drafts generated from static analysis by [legacy-migration-navigator](https://github.com/raj-mad/legacy-migration-navigator). They describe what the code does today and suggest a way to split it. Verify every statement against the code and the business before it goes on a roadmap.",
    "",
    "| File | What it is | Where it goes |",
    "|---|---|---|",
    "| `ARCHITECTURE.md` | Current structure and a suggested target architecture as Mermaid diagrams, with data ownership, communication and migration order suggestions | Keep in the repository. GitHub and GitLab render the diagrams |",
    "| `BOUNDARIES.md` | The module grouping behind the architecture, with shared tables and messaging seams | Keep in the repository |",
    ...(hasSchema
      ? ["| `SCHEMA.md` | Tables, keys, and what each stored procedure, view and trigger reads and writes, found in the SQL files | Keep in the repository. Use it to plan data ownership |"]
      : []),
    "| `REQUIREMENTS.md` | Draft requirements with source citations, all modules | Confluence, a Word document, or your requirements tool |",
    "| `requirements/<module>.md` | The same requirements, one file per module | One Confluence page per module |",
    "| `STORIES.md` | Draft stories with acceptance criteria skeletons, all modules | Reference |",
    "| `stories/<module>.md` | The same stories, one file per module | Reference for a module team |",
    "| `jira-stories.csv` | One epic per module and one story per item | Jira CSV import, see below |",
    "",
    `Modules found: ${modules.join(", ") || "none"}.`,
    "",
    "## Using the files",
    "",
    "- **Jira.** Open Jira settings, choose Import issues from CSV, and upload `jira-stories.csv`. Map Issue Type, Summary, Description, Epic Name, Epic Link and Labels to the fields of the same name. Epics are created first, and each story links to its epic by name.",
    "- **Confluence.** Create a page, choose the Markdown import option, and paste or upload a file from `requirements/`. Mermaid diagrams need a Mermaid macro or an image export.",
    "- **Word.** Convert with pandoc: `pandoc REQUIREMENTS.md -o REQUIREMENTS.docx`.",
    "",
    "## Regenerating",
    "",
    "Run the `export_modernization_pack` tool again. The files are overwritten with fresh output and nothing outside this folder is touched.",
    "",
  ].join("\n");
}

/** Resolves the output folder and refuses anything that leaves the scanned root. */
function resolveOutput(root: string, outputDir: string): string {
  const abs = path.resolve(root, outputDir);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`The output folder must be inside the scanned folder (${root}). Got "${outputDir}".`);
  }
  return abs;
}

export async function exportPack(model: CodebaseModel, options: PackOptions = {}): Promise<PackResult> {
  const root = model.root;
  const outputDir = resolveOutput(root, options.outputDir ?? DEFAULT_DIR);
  const modules = [...groupByModule(model).keys()].sort();

  const files = new Map<string, string>();
  const hasSchema = !!(model.schemaTables?.length || model.routines?.length);
  files.set("README.md", readme(modules, hasSchema));
  files.set("ARCHITECTURE.md", renderArchitecture(model) + "\n");
  if (hasSchema) files.set("SCHEMA.md", renderSchema(model) + "\n");
  files.set("BOUNDARIES.md", renderBoundaries(model) + "\n");
  files.set("REQUIREMENTS.md", renderRequirements(model) + "\n");
  files.set("STORIES.md", renderStories(model) + "\n");
  files.set("jira-stories.csv", toCsv(jiraRows(model)));
  for (const m of modules) {
    files.set(`requirements/${slug(m)}.md`, renderRequirements(model, m) + "\n");
    files.set(`stories/${slug(m)}.md`, renderStories(model, m) + "\n");
  }

  const written: string[] = [];
  for (const [name, text] of [...files].sort((a, b) => a[0].localeCompare(b[0]))) {
    const target = path.join(outputDir, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
    written.push(path.relative(root, target).split(path.sep).join("/"));
  }

  const result: PackResult = { root, outputDir, files: written };
  if (options.branch) {
    result.commit = await commitOnNewBranch(
      root,
      options.branch,
      [path.relative(root, outputDir).split(path.sep).join("/")],
      "Add modernization pack generated by legacy-migration-navigator",
    );
    result.branch = options.branch;
  }
  return result;
}
