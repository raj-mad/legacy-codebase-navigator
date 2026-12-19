import type { CodebaseModel } from "../types.js";
import { routineFinder } from "../scan/resolve.js";
import { cite, groupByModule } from "./modules.js";

export interface StoryDraft {
  title: string;
  /** Story text and acceptance criteria, one entry per line. */
  lines: string[];
}

export interface EpicDraft {
  module: string;
  title: string;
  stories: StoryDraft[];
}

/** Structured drafts, so the same content can be rendered as markdown or exported as CSV. */
export function buildStories(model: CodebaseModel, moduleName?: string): EpicDraft[] {
  const mods = [...groupByModule(model).values()].filter(
    (m) => !moduleName || m.name === moduleName,
  );
  const findRoutine = routineFinder(model.routines ?? []);
  return mods.map((m) => {
    const stories: StoryDraft[] = [];
    const story = (title: string, lines: string[]) => stories.push({ title, lines });

    story(`Bootstrap the ${m.name} service`, [
      "As a platform engineer, I want a Spring Boot skeleton with CI, config and health checks so that the module can be built and deployed independently.",
      "- Given the repo is cloned, when CI runs, then build, tests and health endpoint pass.",
    ]);

    for (const e of m.endpoints) {
      story(`Preserve ${e.method} ${e.path}`, [
        `As an API consumer, I want \`${e.method} ${e.path}\` to behave as it does today so that existing clients keep working.`,
        `- Given the legacy behavior in \`${e.handler}\` (${cite(e.ref)}), when the same request is sent, then status, body and side effects match.`,
        "- TODO: add business rules and error cases found while reading the handler.",
      ]);
    }

    const tables = [...new Set(m.dataAccess.map((d) => d.target))];
    if (tables.length) {
      story(`Define data ownership for ${tables.join(", ")}`, [
        "As a data owner, I want clear ownership and an access path for these tables so that the service does not depend on a shared database.",
        "- Given the tables used by this module, when other modules need the data, then they go through an API or event rather than direct SQL.",
        ...m.dataAccess
          .filter((d) => d.kind === "stored-procedure")
          .map((d) => {
            const r = findRoutine(d.target);
            const detail = r
              ? ` It is defined at ${cite(r.ref)}${r.reads.length ? `, reads ${r.reads.join(", ")}` : ""}${r.writes.length ? `, writes ${r.writes.join(", ")}` : ""}${r.dynamicSql ? ", and builds SQL at run time" : ""}.`
              : "";
            return `- TODO: port or replace stored procedure \`${d.target}\` (called at ${cite(d.ref)}).${detail}`;
          }),
      ]);
    }

    for (const x of m.messaging) {
      story(`${x.role === "consumer" ? "Consume" : "Publish"} \`${x.destination}\` (${x.technology})`, [
        `As an integration owner, I want the ${x.role} behavior for \`${x.destination}\` preserved so that downstream systems are unaffected.`,
        `- Source: ${cite(x.ref)}. TODO: capture message schema, ordering and retry expectations.`,
      ]);
    }
    return { module: m.name, title: `Re-platform ${m.name} as a Spring Boot microservice`, stories };
  });
}

export function renderStories(model: CodebaseModel, moduleName?: string): string {
  const epics = buildStories(model, moduleName);
  if (!epics.length) return `No findings for module "${moduleName ?? "*"}".`;

  const out: string[] = [
    "# Draft stories (refine with business context before backlog entry)",
    "",
  ];
  for (const e of epics) {
    out.push(`## Epic: ${e.title}`, "");
    e.stories.forEach((s, i) => out.push(`### S${i + 1}. ${s.title}`, ...s.lines, ""));
  }
  return out.join("\n");
}
