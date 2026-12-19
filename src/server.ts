import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getModel } from "./store.js";
import { scanCodebase } from "./scan/scan.js";
import { renderBoundaries, renderRequirements } from "./generate/requirements.js";
import { renderStories } from "./generate/stories.js";
import { renderArchitecture } from "./generate/architecture.js";
import { cite } from "./generate/modules.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (e: unknown): ToolResult => ({
  content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
  isError: true,
});

const pathArg = z.string().describe("Absolute path to the root of the codebase");

export function createServer(): McpServer {
  const server = new McpServer({ name: "legacy-codebase-navigator", version: "0.1.0" });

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
      description: "List tables, entities and stored procedures the code touches, with read/write/call operations.",
      inputSchema: { path: pathArg },
    },
    async ({ path }) => {
      try {
        const m = await getModel(path);
        const rows = m.dataAccess.map((d) => `${d.kind} ${d.target} [${d.operation}]  (${cite(d.ref)})`);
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
