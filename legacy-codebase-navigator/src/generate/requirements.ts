import type { CodebaseModel } from "../types.js";
import { cite, groupByModule } from "./modules.js";

export function renderBoundaries(model: CodebaseModel): string {
  const mods = [...groupByModule(model).values()];
  if (!mods.length) return "No modules found. Run scan_codebase on a supported codebase first.";
  const rows = mods.map(
    (m) =>
      `| ${m.name} | ${m.endpoints.length} | ${new Set(m.dataAccess.map((d) => d.target.toLowerCase())).size} | ${m.messaging.length} |`,
  );
  return [
    "# Candidate service boundaries",
    "",
    "Heuristic grouping by package folder. Validate against shared tables and call graphs before committing.",
    "",
    "| Module | Endpoints | Tables/procs | Messaging links |",
    "|---|---|---|---|",
    ...rows,
  ].join("\n");
}

export function renderRequirements(model: CodebaseModel, moduleName?: string): string {
  const mods = [...groupByModule(model).values()].filter(
    (m) => !moduleName || m.name === moduleName,
  );
  if (!mods.length) return `No findings for module "${moduleName ?? "*"}".`;

  const out: string[] = ["# Draft requirements (generated from static analysis)", ""];
  for (const m of mods) {
    const tag = m.name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "MOD";
    let n = 0;
    const id = () => `REQ-${tag}-${String(++n).padStart(3, "0")}`;

    out.push(`## Module: ${m.name}`, "");
    if (m.components.length) {
      out.push(
        "Components: " + m.components.map((c) => `${c.name} (${c.kind})`).join(", "),
        "",
      );
    }
    if (m.endpoints.length) {
      out.push("### Functional (API)");
      for (const e of m.endpoints)
        out.push(
          `- ${id()}: The service shall expose \`${e.method} ${e.path}\` (handler \`${e.handler}\`). Source: ${cite(e.ref)}`,
        );
      out.push("");
    }
    if (m.dataAccess.length) {
      out.push("### Data");
      for (const d of m.dataAccess) {
        const verb =
          d.kind === "stored-procedure"
            ? `invoke stored procedure \`${d.target}\``
            : d.kind === "jpa-entity"
              ? `own the persisted entity/table \`${d.target}\``
              : `${d.operation === "read" ? "read from" : "write to"} \`${d.target}\``;
        out.push(`- ${id()}: The service shall ${verb}. Source: ${cite(d.ref)}`);
      }
      out.push("");
    }
    if (m.messaging.length) {
      out.push("### Integration (messaging)");
      for (const x of m.messaging)
        out.push(
          `- ${id()}: The service shall ${x.role === "consumer" ? "consume from" : "publish to"} ${x.technology} destination \`${x.destination}\`. Source: ${cite(x.ref)}`,
        );
      out.push("");
    }
    out.push(
      "### Open questions",
      "- Business rules, validations and error handling are not extracted by the scanner. Read the handlers and services above and add them.",
      "- Confirm which tables are shared with other modules before assigning data ownership.",
      "",
    );
  }
  return out.join("\n");
}
