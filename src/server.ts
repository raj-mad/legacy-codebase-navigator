import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getModel } from "./store.js";
import { scanCodebase } from "./scan/scan.js";
import { renderBoundaries, renderRequirements } from "./generate/requirements.js";
import { renderStories } from "./generate/stories.js";
import { renderArchitecture } from "./generate/architecture.js";
import { exportPack } from "./export/pack.js";
import { renderSchema } from "./generate/schema.js";
import { cite } from "./generate/modules.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (e: unknown): ToolResult => ({
  content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
  isError: true,
});

const pathArg = z.string().describe("Absolute path to the root of the codebase");

export function createServer(): McpServer {
  const server = new McpServer({ name: "legacy-migration-navigator", version: "0.1.0" });

  server.registerTool(
    "scan_codebase",
    {
      title: "Scan codebase",
      description:
        "Scan a legacy codebase and build an index of components, endpoints, data access and messaging. Saves the index to .navigator/model.json. Run this first.",
      inputSchema: { path: pathArg },
    },
    async ({ path }) => {
      try {
        const m = await scanCodebase(path);
        return ok(
          [
            `Scanned ${m.root}`,
            `Files by language: ${JSON.stringify(m.languages)}`,
            `Components: ${m.components.length}, endpoints: ${m.endpoints.length}, data access: ${m.dataAccess.length}, messaging links: ${m.messaging.length}`,
            m.fileCount > 0 && Object.keys(m.languages).every((l) => l !== "java")
              ? "Note: only Java has an analyzer so far. Other languages are counted but not analyzed."
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "list_endpoints",
    {
      title: "List endpoints",
      description: "List HTTP endpoints found in the codebase, with source locations.",
      inputSchema: { path: pathArg, filter: z.string().optional().describe("Substring to match in path or controller") },
    },
    async ({ path, filter }) => {
      try {
        const m = await getModel(path);
        const rows = m.endpoints
          .filter((e) => !filter || `${e.path} ${e.controller ?? ""}`.includes(filter))
          .map((e) => `${e.method} ${e.path}  ->  ${e.controller ?? "?"}.${e.handler}  (${cite(e.ref)})`);
        return ok(rows.length ? rows.join("\n") : "No endpoints found.");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "map_data_access",
    {
      title: "Map data access",
      description:
        "List tables, entities and stored procedures the code touches, with read/write/call operations. When SQL files define a called procedure or a queried view, the tables it reads and writes are listed too, marked with via.",
      inputSchema: { path: pathArg },
    },
    async ({ path }) => {
      try {
        const m = await getModel(path);
        const rows = m.dataAccess.map((d) => `${d.kind} ${d.target} [${d.operation}${d.via ? ` via ${d.via}` : ""}]  (${cite(d.ref)})`);
        return ok(rows.length ? rows.join("\n") : "No data access found.");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "map_messaging",
    {
      title: "Map messaging",
      description: "List message consumers and producers (JMS, Kafka, RabbitMQ, SQS) with destinations.",
      inputSchema: { path: pathArg },
    },
    async ({ path }) => {
      try {
        const m = await getModel(path);
        const rows = m.messaging.map((x) => `${x.role} ${x.technology} ${x.destination}  (${cite(x.ref)})`);
        return ok(rows.length ? rows.join("\n") : "No messaging found.");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "propose_service_boundaries",
    {
      title: "Propose service boundaries",
      description:
        "Group findings into candidate microservice modules by real coupling: type dependencies and shared tables. Reports shared tables, cross-module dependencies and messaging seams.",
      inputSchema: { path: pathArg },
    },
    async ({ path }) => {
      try {
        return ok(renderBoundaries(await getModel(path)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "generate_architecture",
    {
      title: "Generate architecture",
      description:
        "Draw the current structure of the codebase and a suggested target architecture as Mermaid diagrams. Also suggests data ownership for shared tables, how modules should communicate, and a migration order. Suggestions are rule-based starting points for a design discussion.",
      inputSchema: {
        path: pathArg,
        view: z
          .enum(["all", "current", "target"])
          .optional()
          .describe("current: the structure as found. target: the proposed services and suggestions. Default all."),
      },
    },
    async ({ path, view }) => {
      try {
        return ok(renderArchitecture(await getModel(path), view ?? "all"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "map_schema",
    {
      title: "Map database schema",
      description:
        "List the tables, keys, indexes, stored procedures, functions, triggers and views found in SQL files (Oracle, DB2, PostgreSQL, MySQL). For each routine it shows the tables it reads and writes and which code calls it. Also lists tables no code touches and foreign keys that cross proposed modules. Reads DDL text only, not a live database.",
      inputSchema: {
        path: pathArg,
        table: z.string().optional().describe("Show only this table."),
      },
    },
    async ({ path, table }) => {
      try {
        return ok(renderSchema(await getModel(path), table));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "export_modernization_pack",
    {
      title: "Export modernization pack",
      description:
        "Write the architecture report, boundaries, requirements, stories and a Jira CSV into the analyzed codebase (default folder docs/modernization), so they can be reviewed in a pull request. Requirements are markdown for Confluence or Word, stories are a Jira-importable CSV. With a branch name it also creates a local git branch and commits only that folder. It never pushes: publishing the branch and opening the pull request are left to the user.",
      inputSchema: {
        path: pathArg,
        output_dir: z
          .string()
          .optional()
          .describe("Folder for the documents, relative to the codebase root. Default docs/modernization."),
        branch: z
          .string()
          .optional()
          .describe("Create this local git branch and commit the pack on it. Not pushed."),
      },
    },
    async ({ path, output_dir, branch }) => {
      try {
        const r = await exportPack(await getModel(path), { outputDir: output_dir, branch });
        const lines = [`Wrote ${r.files.length} files to ${r.outputDir}`, ...r.files.map((f) => `  ${f}`)];
        if (r.branch) {
          lines.push(
            "",
            `Committed on local branch ${r.branch} (${r.commit}). Nothing was pushed.`,
            `Next: git push -u origin ${r.branch}, then open a pull request into the default branch.`,
          );
        } else {
          lines.push("", "No branch was created. Call again with a branch name to commit the pack for a pull request.");
        }
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "generate_requirements",
    {
      title: "Generate requirements",
      description: "Generate draft requirements with source citations for one module or all modules.",
      inputSchema: { path: pathArg, module: z.string().optional() },
    },
    async ({ path, module }) => {
      try {
        return ok(renderRequirements(await getModel(path), module));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "generate_stories",
    {
      title: "Generate stories",
      description: "Generate draft microservice migration stories with acceptance criteria skeletons.",
      inputSchema: { path: pathArg, module: z.string().optional() },
    },
    async ({ path, module }) => {
      try {
        return ok(renderStories(await getModel(path), module));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
