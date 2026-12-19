import type { CodebaseModel, DataAccess } from "../types.js";
import { normalizeTable, resolveDependencies, type Seam, type CrossForeignKey } from "./graph.js";
import { boundariesOf, groupByModule } from "./modules.js";

// Architecture report: the current structure found in the code, a proposed
// service map, and rule-based suggestions for data ownership, communication
// and migration order. Everything is derived from the model. The suggestions
// are starting points for a design discussion, not decisions.

export type View = "all" | "current" | "target";

export interface TableConsumer {
  module: string;
  operations: string[]; // read, write, call, mapping
  writes: boolean;
  pattern: string;
  refs: { file: string; line: number }[];
}

export interface TableOwnership {
  table: string;
  kind: "table" | "procedure";
  owner: string;
  shared: boolean;
  accessCount: number;
  consumers: TableConsumer[]; // modules other than the owner
}

export interface MigrationStep {
  module: string;
  dependsOn: string[];
  dependedOnBy: string[];
  sharedTables: string[]; // tables owned elsewhere that this module touches
  publishes: string[];
  consumes: string[];
  score: number;
  note: string;
}

export interface ArchitectureAnalysis {
  graphBased: boolean;
  modules: string[];
  tables: TableOwnership[];
  calls: { from: string; to: string; weight: number; examples: string[] }[];
  seams: Seam[];
  /** Foreign keys between tables that belong to different modules. */
  foreignKeys: CrossForeignKey[];
  order: MigrationStep[];
}

const WRITE_SCORE: Record<DataAccess["operation"], number> = { write: 3, unknown: 3, call: 2, read: 1 };

const opLabel = (d: DataAccess) =>
  (d.operation === "unknown" ? "mapping" : d.operation) + (d.via ? ` (via ${d.via})` : "");

function pattern(kind: TableOwnership["kind"], writes: boolean): string {
  if (writes && kind === "procedure") {
    return "Port the procedure into the owner or expose it through the owner's API";
  }
  if (writes) return "Route writes through the owner's API, or move this logic into the owner";
  return "The owner exposes a read API or a replicated read model fed by events";
}

export function analyzeArchitecture(model: CodebaseModel): ArchitectureAnalysis {
  const boundaries = boundariesOf(model);
  if (!boundaries.graphBased) {
    return { graphBased: false, modules: [], tables: [], calls: [], seams: [], foreignKeys: [], order: [] };
  }
  const modules = boundaries.modules.map((m) => m.name);
  const slices = groupByModule(model);

  // Gather accesses per table or procedure and module.
  const access = new Map<string, { kind: TableOwnership["kind"]; name: string; list: { module: string; d: DataAccess }[] }>();
  for (const [module, slice] of slices) {
    if (!modules.includes(module)) continue;
    for (const d of slice.dataAccess) {
      const proc = d.kind === "stored-procedure";
      const key = (proc ? "proc:" : "") + normalizeTable(d.target);
      const entry = access.get(key) ?? {
        kind: proc ? ("procedure" as const) : ("table" as const),
        name: normalizeTable(d.target),
        list: [],
      };
      entry.list.push({ module, d });
      access.set(key, entry);
    }
  }

  const placement = new Map<string, string>();
  for (const m of boundaries.modules) for (const t of m.tables) placement.set(t, m.name);

  const tables: TableOwnership[] = [];
  for (const [key, entry] of access) {
    const score = new Map<string, number>();
    for (const { module, d } of entry.list) {
      score.set(module, (score.get(module) ?? 0) + WRITE_SCORE[d.operation]);
    }
    const ranked = [...score.entries()].sort(
      (a, b) =>
        b[1] - a[1] ||
        Number(placement.get(key) === b[0]) - Number(placement.get(key) === a[0]) ||
        a[0].localeCompare(b[0]),
    );
    const owner = ranked[0][0];
    const consumers: TableConsumer[] = [];
    for (const [module] of [...score.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (module === owner) continue;
      const mine = entry.list.filter((x) => x.module === module);
      const writes = mine.some((x) => x.d.operation !== "read");
      consumers.push({
        module,
        operations: [...new Set(mine.map((x) => opLabel(x.d)))].sort(),
        writes,
        pattern: pattern(entry.kind, writes),
        refs: mine.map((x) => x.d.ref),
      });
    }
    tables.push({
      table: entry.name,
      kind: entry.kind,
      owner,
      shared: consumers.length > 0,
      accessCount: entry.list.length,
      consumers,
    });
  }
  tables.sort((a, b) => a.table.localeCompare(b.table) || a.kind.localeCompare(b.kind));

  // Who depends on whom: direct type references plus tables owned elsewhere.
  const dependsOn = new Map<string, Set<string>>(modules.map((m) => [m, new Set()]));
  const dependedOnBy = new Map<string, Set<string>>(modules.map((m) => [m, new Set()]));
  const link = (from: string, to: string) => {
    if (from === to) return;
    dependsOn.get(from)?.add(to);
    dependedOnBy.get(to)?.add(from);
  };
  for (const c of boundaries.crossDependencies) link(c.from, c.to);
  for (const fk of boundaries.crossForeignKeys) link(fk.fromModule, fk.toModule);
  const sharedTouched = new Map<string, string[]>(modules.map((m) => [m, []]));
  for (const t of tables) {
    for (const c of t.consumers) {
      link(c.module, t.owner);
      sharedTouched.get(c.module)?.push(t.kind === "procedure" ? `${t.table}()` : t.table);
    }
  }

  const publishes = new Map<string, Set<string>>(modules.map((m) => [m, new Set()]));
  const consumes = new Map<string, Set<string>>(modules.map((m) => [m, new Set()]));
  for (const s of boundaries.seams) {
    publishes.get(s.from)?.add(s.destination);
    consumes.get(s.to)?.add(s.destination);
  }

  const order: MigrationStep[] = modules.map((m) => {
    const out = [...dependsOn.get(m)!].sort();
    const inn = [...dependedOnBy.get(m)!].sort();
    const cycle = out.filter((x) => inn.includes(x));
    let note: string;
    if (cycle.length) note = `Circular with ${cycle.join(", ")}. Break the cycle first, with an event or by moving the shared data to one side.`;
    else if (!out.length && inn.length) note = "No outbound dependencies. Other modules rely on it, so give it a stable API first.";
    else if (!out.length) note = "Independent. Can be extracted at any time.";
    else if (!inn.length) note = `Depends on ${out.join(", ")}. Extract after ${out.length > 1 ? "those" : "it"}, or replace the dependencies with APIs first.`;
    else note = `Depends on ${out.join(", ")} and is used by ${inn.join(", ")}. Extract later.`;
    return {
      module: m,
      dependsOn: out,
      dependedOnBy: inn,
      sharedTables: [...new Set(sharedTouched.get(m)!)].sort(),
      publishes: [...publishes.get(m)!].sort(),
      consumes: [...consumes.get(m)!].sort(),
      score: out.length * 2 + inn.length,
      note,
    };
  });
  order.sort((a, b) => a.score - b.score || a.module.localeCompare(b.module));

  return {
    graphBased: true,
    modules,
    tables,
    calls: boundaries.crossDependencies,
    seams: boundaries.seams,
    foreignKeys: boundaries.crossForeignKeys,
    order,
  };
}

// ---------------------------------------------------------------- Mermaid

const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
const label = (s: string) => s.replace(/["<>`]/g, "'").replace(/\|/g, "/");
const list = (names: string[], max = 3) =>
  names.length <= max
    ? names.join(", ")
    : `${names.slice(0, max).join(", ")} +${names.length - max} more`;

const LAYERS = [
  ["ctrl", "Controllers"],
  ["svc", "Services"],
  ["repo", "Repositories"],
  ["ent", "Entities"],
  ["other", "Other classes"],
] as const;
type Layer = (typeof LAYERS)[number][0];

const COUNTED_KINDS = new Set(["field", "constructor", "creates", "static-call", "extends", "implements", "generic"]);

function currentStructure(model: CodebaseModel, a: ArchitectureAnalysis): string {
  const boundaries = boundariesOf(model);
  const kindOf = new Map<string, Layer>();
  const compKind = new Map(model.components.map((c) => [c.id, c.kind]));
  for (const t of model.types) {
    const k = t.componentId ? compKind.get(t.componentId) : undefined;
    kindOf.set(t.id, k === "controller" ? "ctrl" : k === "service" ? "svc" : k === "repository" ? "repo" : k === "entity" ? "ent" : "other");
  }
  const hubNames = new Set(boundaries.sharedTypes.map((t) => t.name));
  const typeModule = (id: string) => boundaries.moduleOfType.get(id);
  const nodeOf = (id: string): string | undefined => {
    const m = typeModule(id);
    const t = model.types.find((x) => x.id === id);
    if (!m || !t || !a.modules.includes(m) || hubNames.has(t.name)) return undefined;
    return `n_${slug(m)}_${kindOf.get(id)}`;
  };

  const out: string[] = ["flowchart LR"];
  const members = new Map<string, string[]>();
  for (const t of model.types) {
    const n = nodeOf(t.id);
    if (n) members.set(n, [...(members.get(n) ?? []), t.name.split(".").pop()!]);
  }
  for (const m of a.modules) {
    out.push(`  subgraph sg_${slug(m)}["${label(m)}"]`);
    for (const [layer, title] of LAYERS) {
      const names = members.get(`n_${slug(m)}_${layer}`);
      if (!names) continue;
      out.push(`    n_${slug(m)}_${layer}["${title} (${names.length})<br/>${label(list([...names].sort()))}"]`);
    }
    out.push("  end");
  }

  const seen = new Set<string>();
  const edge = (line: string) => {
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  };
  for (const { d, target } of resolveDependencies(model).resolved) {
    if (!COUNTED_KINDS.has(d.kind)) continue;
    const from = nodeOf(d.from);
    const to = nodeOf(target.id);
    if (!from || !to || from === to) continue;
    const cross = typeModule(d.from) !== typeModule(target.id);
    edge(cross ? `  ${from} -.->|"uses"| ${to}` : `  ${from} --> ${to}`);
  }

  // Tables, capped so a large schema stays readable.
  const shown = [...a.tables].sort((x, y) => y.accessCount - x.accessCount || x.table.localeCompare(y.table)).slice(0, 25);
  const shownKeys = new Set(shown.map((t) => (t.kind === "procedure" ? "proc:" : "") + t.table));
  for (const t of shown) {
    const id = `t_${t.kind === "procedure" ? "p_" : ""}${slug(t.table)}`;
    out.push(`  ${id}[("${t.kind === "procedure" ? "proc " : ""}${label(t.table)}")]`);
  }
  for (const d of model.dataAccess) {
    const key = (d.kind === "stored-procedure" ? "proc:" : "") + normalizeTable(d.target);
    const from = d.owner ? nodeOf(d.owner) : undefined;
    if (!from || !shownKeys.has(key)) continue;
    const id = `t_${d.kind === "stored-procedure" ? "p_" : ""}${slug(normalizeTable(d.target))}`;
    edge(`  ${from} -->|"${opLabel(d)}"| ${id}`);
  }

  // Messaging destinations.
  const queues = new Set<string>();
  for (const x of model.messaging) {
    const n = x.owner ? nodeOf(x.owner) : undefined;
    if (!n) continue;
    const q = `q_${slug(x.technology + "_" + x.destination)}`;
    if (!queues.has(q)) {
      queues.add(q);
      out.push(`  ${q}{{"${label(x.destination)}"}}`);
    }
    edge(x.role === "producer" ? `  ${n} -->|"publishes"| ${q}` : `  ${q} -->|"consumes"| ${n}`);
  }
  return out.join("\n");
}

function proposedMap(model: CodebaseModel, a: ArchitectureAnalysis): string {
  const slices = groupByModule(model);
  const out: string[] = ["flowchart LR"];
  const owned = new Map<string, TableOwnership[]>();
  for (const t of a.tables) owned.set(t.owner, [...(owned.get(t.owner) ?? []), t]);
  const tableId = (t: TableOwnership) => `tb_${t.kind === "procedure" ? "p_" : ""}${slug(t.table)}`;

  for (const m of a.modules) {
    const s = slices.get(m);
    out.push(`  subgraph sv_${slug(m)}["${label(m)} service"]`);
    if (s?.endpoints.length) {
      const eps = s.endpoints.map((e) => `${e.method} ${e.path}`);
      out.push(`    api_${slug(m)}["API: ${eps.length} endpoint${eps.length === 1 ? "" : "s"}<br/>${label(list(eps, 3))}"]`);
    }
    out.push(`    core_${slug(m)}["Logic: ${boundariesOf(model).modules.find((x) => x.name === m)?.types.length ?? 0} types"]`);
    if (s?.endpoints.length) out.push(`    api_${slug(m)} --> core_${slug(m)}`);
    for (const t of owned.get(m) ?? []) {
      out.push(`    ${tableId(t)}[("${t.kind === "procedure" ? "proc " : ""}${label(t.table)}")]`);
      out.push(`    core_${slug(m)} --> ${tableId(t)}`);
    }
    out.push("  end");
  }

  const seen = new Set<string>();
  const edge = (line: string) => {
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  };
  for (const c of a.calls) edge(`  core_${slug(c.from)} -->|"API call"| core_${slug(c.to)}`);
  const sharedIds: string[] = [];
  for (const t of a.tables) {
    if (!t.shared) continue;
    sharedIds.push(tableId(t));
    for (const c of t.consumers) {
      edge(`  core_${slug(c.module)} -.->|"${c.writes ? "writes (shared)" : "reads (shared)"}"| ${tableId(t)}`);
    }
  }
  for (const s of a.seams) {
    const q = `q_${slug(s.technology + "_" + s.destination)}`;
    edge(`  ${q}{{"${label(s.destination)}"}}`);
    edge(`  core_${slug(s.from)} -->|"publishes"| ${q}`);
    edge(`  ${q} -->|"consumes"| core_${slug(s.to)}`);
  }
  if (sharedIds.length) {
    out.push("  classDef shared fill:#fdecea,stroke:#c0392b,stroke-width:2px");
    out.push(`  class ${sharedIds.join(",")} shared`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------- report

const cite = (r: { file: string; line: number }) => `${r.file}:${r.line}`;
const cell = (s: string) => s.replace(/\|/g, "/");

export function renderArchitecture(model: CodebaseModel, view: View = "all"): string {
  const a = analyzeArchitecture(model);
  if (!a.graphBased) {
    return "No type information in this model, so no architecture can be drawn. Run scan_codebase again.";
  }
  const showCurrent = view === "all" || view === "current";
  const showTarget = view === "all" || view === "target";
  const single = a.modules.length < 2;

  const out: string[] = [
    "# Architecture report",
    "",
    `Generated from static analysis: ${a.modules.length} module${a.modules.length === 1 ? "" : "s"}, ${model.endpoints.length} endpoints, ${a.tables.length} tables and procedures, ${model.messaging.length} messaging links. Proposed services, owners and patterns are suggestions to start a design discussion. Check them against the code and the business before committing.`,
    "",
  ];

  if (showCurrent) {
    out.push(
      "## Current structure",
      "",
      "What the code does today, grouped by proposed module. Solid arrows are references inside a module. Dashed arrows cross module lines and are the coupling to break. Cylinders are tables and procedures, hexagons are messaging destinations.",
      "",
      "```mermaid",
      currentStructure(model, a),
      "```",
      "",
    );
  }

  if (!showTarget) return out.join("\n");

  if (single) {
    out.push(
      "## Proposed service map",
      "",
      `Only one module was found${a.modules[0] ? ` (${a.modules[0]})` : ""}. The code reads as a single service, so there is nothing to split. If you expected several, check the dependency grouping with propose_service_boundaries.`,
      "",
    );
    return out.join("\n");
  }

  out.push(
    "## Proposed service map",
    "",
    "One box per proposed service with the tables it should own. Solid arrows are API calls found in the code. Dashed red arrows are direct database sharing that needs a decision. Hexagons are queues between services.",
    "",
    "```mermaid",
    proposedMap(model, a),
    "```",
    "",
  );

  out.push("## Suggested data ownership", "");
  const shared = a.tables.filter((t) => t.shared);
  if (!shared.length) {
    out.push("No table or procedure is touched by more than one module.", "");
  } else {
    out.push(
      "The owner is the module that writes the table most. Every other module needs a way to get the data without touching the table.",
      "",
      "| Table | Suggested owner | Other module | Access | Suggested pattern | Evidence |",
      "|---|---|---|---|---|---|",
    );
    for (const t of shared) {
      for (const c of t.consumers) {
        out.push(
          `| \`${t.table}${t.kind === "procedure" ? "()" : ""}\` | ${t.owner} | ${c.module} | ${c.operations.join(", ")} | ${cell(c.pattern)} | ${c.refs.slice(0, 2).map(cite).join("; ")} |`,
        );
      }
    }
    out.push("");
  }

  if (a.foreignKeys.length) {
    out.push(
      "## Foreign keys across services",
      "",
      "These keys point from a table in one proposed service to a table in another. They cannot stay as database constraints once the tables live in different databases. Keep the id as a plain column, check it through the owner's API or an event, and let the owner delete or archive in a way the others can follow.",
      "",
      "| Table | Key | References | From | To | Defined in |",
      "|---|---|---|---|---|---|",
    );
    for (const fk of a.foreignKeys) {
      out.push(
        `| \`${fk.table.toLowerCase()}\` | ${fk.columns.join(", ")} | \`${fk.refTable.toLowerCase()}\` | ${fk.fromModule} | ${fk.toModule} | ${fk.file}:${fk.line} |`,
      );
    }
    out.push("");
  }

  out.push("## Suggested communication", "");
  if (!a.calls.length && !a.seams.length) {
    out.push("No calls or events cross module lines.", "");
  } else {
    for (const c of a.calls) {
      out.push(`- **${c.from} calls ${c.to}** (coupling ${c.weight}): ${c.examples.join("; ")}. Replace the direct reference with an API, or an event if the caller does not need an answer.`);
    }
    for (const s of a.seams) {
      out.push(`- **${s.from} publishes \`${s.destination}\`, ${s.to} consumes it** (${s.technology}). Already asynchronous, so this is the cleanest seam. Keep it and define the message schema.`);
    }
    out.push("");
  }

  out.push(
    "## Suggested migration order",
    "",
    "Least entangled first, scored as two points per module it depends on plus one per module that depends on it. Dependencies include direct references and tables owned by another module.",
    "",
    "| Order | Module | Depends on | Used by | Shared tables touched | Events | Note |",
    "|---|---|---|---|---|---|---|",
  );
  a.order.forEach((s, i) => {
    const events = [
      ...s.publishes.map((d) => `publishes ${d}`),
      ...s.consumes.map((d) => `consumes ${d}`),
    ].join("; ");
    out.push(
      `| ${i + 1} | ${s.module} | ${s.dependsOn.join(", ") || "none"} | ${s.dependedOnBy.join(", ") || "none"} | ${s.sharedTables.map((t) => `\`${t}\``).join(", ") || "none"} | ${events || "none"} | ${cell(s.note)} |`,
    );
  });
  out.push("");
  return out.join("\n");
}
