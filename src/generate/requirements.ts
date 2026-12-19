import type { CodebaseModel } from "../types.js";
import { routineFinder } from "../scan/resolve.js";
import { boundariesOf, cite, groupByModule } from "./modules.js";

export function renderBoundaries(model: CodebaseModel): string {
  const mods = [...groupByModule(model).values()];
  if (!mods.length) return "No modules found. Run scan_codebase on a supported codebase first.";
  const analysis = boundariesOf(model);

  const rows = mods.map(
    (m) =>
      `| ${m.name} | ${m.endpoints.length} | ${new Set(m.dataAccess.map((d) => d.target.toLowerCase())).size} | ${m.messaging.length} |`,
  );
  const out: string[] = ["# Candidate service boundaries", ""];

  if (!analysis.graphBased) {
    out.push(
      "Grouped by package folder because this model has no type information. Run scan_codebase again to get coupling-based boundaries.",
      "",
    );
  } else {
    out.push(
      "Grouped by coupling: type dependencies (fields, constructors, inheritance, object creation) and shared tables pull code together. Messaging does not, because a queue is a natural seam. Validate the groups by reading the code.",
      "",
    );
  }
  out.push("| Module | Endpoints | Tables/procs | Messaging links |", "|---|---|---|---|", ...rows, "");

  if (analysis.graphBased) {
    out.push("## Modules", "");
    for (const m of analysis.modules) {
      const total = m.internalWeight + m.externalWeight;
      const cohesion = total ? Math.round((m.internalWeight / total) * 100) : 100;
      out.push(
        `### ${m.name}`,
        `- Types (${m.types.length}): ${m.types.join(", ")}`,
        `- Tables placed here: ${m.tables.length ? m.tables.map((t) => `\`${t.replace(/^proc:/, "")}\``).join(", ") : "none"}`,
        `- Cohesion: ${cohesion}% of coupling weight stays inside the module`,
        "",
      );
    }

    out.push("## Shared tables", "");
    if (analysis.sharedTables.length) {
      out.push("Tables touched from more than one module. Each needs an owner and an API or event for the others.", "");
      for (const t of analysis.sharedTables) {
        out.push(`- \`${t.table}\` (placed in ${t.owner}):`);
        for (const a of t.access) out.push(`  - ${a.module}, ${a.operation}${a.via ? ` via ${a.via}` : ""}: ${a.file}:${a.line}`);
      }
    } else {
      out.push("None found.");
    }
    out.push("");

    if (analysis.sharedTypes.length) {
      out.push("## Shared base types", "");
      out.push(
        "Types extended or implemented by many others. Their inheritance links were ignored when grouping, so they do not glue modules together. Each module will need its own copy or a small shared library.",
        "",
      );
      for (const t of analysis.sharedTypes)
        out.push(`- \`${t.name}\`: ${t.dependents} subtypes in ${t.modules.join(", ") || "no module"}`);
      out.push("");
    }

    out.push("## Dependencies between modules", "");
    if (analysis.crossDependencies.length) {
      for (const d of analysis.crossDependencies)
        out.push(`- ${d.from} -> ${d.to} (weight ${d.weight}): ${d.examples.join("; ")}`);
    } else {
      out.push("None found.");
    }
    out.push("");

    if (analysis.crossForeignKeys.length) {
      out.push("## Foreign keys across modules", "");
      out.push("Keys from a table in one module to a table placed in another. Each needs a decision before the tables can live in separate databases.", "");
      for (const fk of analysis.crossForeignKeys) {
        out.push(
          `- \`${fk.table.toLowerCase()}.${fk.columns.join(", ")}\` -> \`${fk.refTable.toLowerCase()}\` (${fk.fromModule} -> ${fk.toModule}): ${fk.file}:${fk.line}`,
        );
      }
      out.push("");
    }

    out.push("## Messaging seams", "");
    if (analysis.seams.length) {
      for (const s of analysis.seams)
        out.push(`- \`${s.destination}\` (${s.technology}): ${s.from} publishes, ${s.to} consumes`);
    } else {
      out.push("None found.");
    }
    out.push("");

    if (analysis.ambiguous.length) {
      out.push(
        "## Unresolved",
        "",
        `These type names matched more than one class, so the references were not used: ${analysis.ambiguous.join(", ")}.`,
        "",
      );
    }
  }
  return out.join("\n");
}

export function renderRequirements(model: CodebaseModel, moduleName?: string): string {
  const mods = [...groupByModule(model).values()].filter(
    (m) => !moduleName || m.name === moduleName,
  );
  if (!mods.length) return `No findings for module "${moduleName ?? "*"}".`;

  const findRoutine = routineFinder(model.routines ?? []);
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
        const routine = d.kind === "stored-procedure" ? findRoutine(d.target) : undefined;
        const verb =
          d.kind === "stored-procedure"
            ? `invoke stored procedure \`${d.target}\`${routine ? ` (defined at ${cite(routine.ref)})` : ""}`
            : d.kind === "jpa-entity"
              ? `own the persisted entity/table \`${d.target}\``
              : `${d.operation === "read" ? "read from" : "write to"} \`${d.target}\`${d.via ? ` through \`${d.via}\`` : ""}`;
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
