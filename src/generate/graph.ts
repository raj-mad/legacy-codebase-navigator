import type { CodebaseModel, Dependency, DependencyKind, TypeNode } from "../types.js";
import { makeModuleNamer } from "./packages.js";

// Coupling-based clustering. Types and tables are nodes. Dependencies between
// types and accesses from types to tables are weighted edges. Louvain
// modularity finds groups that are tightly coupled inside and loosely coupled
// outside. Messaging is deliberately not an edge: a queue between two groups is
// the seam where a service boundary can sit.

const DEPENDENCY_WEIGHT: Record<DependencyKind, number> = {
  contains: 5,
  extends: 3,
  implements: 3,
  field: 2,
  constructor: 2,
  generic: 2,
  creates: 1,
  "static-call": 1,
  signature: 0.5,
  local: 0.5,
};

// Pulls closer than this count as equal when a type chooses between groups, and its folder decides.
const TIE_TOLERANCE = 0.5;
const TABLE_WEIGHT = { write: 3, call: 2, unknown: 3, read: 1 } as const;

export interface BoundaryModule {
  name: string;
  types: string[];
  typeIds: string[];
  tables: string[]; // tables assigned to this module
  /** Weight of edges inside the module and across its boundary. */
  internalWeight: number;
  externalWeight: number;
}

/** A type with many subtypes and no findings of its own, such as a base entity. */
export interface SharedType {
  name: string;
  dependents: number;
  modules: string[];
}

export interface SharedTable {
  table: string;
  owner: string; // module the clustering placed the table in
  modules: string[]; // every module that touches it
  access: { module: string; operation: string; via?: string; file: string; line: number }[];
}

export interface Seam {
  destination: string;
  technology: string;
  from: string; // producing module
  to: string; // consuming module
}

export interface CrossDependency {
  from: string;
  to: string;
  weight: number;
  examples: string[];
}

/** A foreign key between tables that the clustering placed in different modules. */
export interface CrossForeignKey {
  table: string; // the table that holds the key
  refTable: string;
  columns: string[];
  fromModule: string;
  toModule: string;
  constraint?: string;
  file: string;
  line: number;
}

export interface BoundaryAnalysis {
  /** False when the model has no type information, for example an old model.json. */
  graphBased: boolean;
  modules: BoundaryModule[];
  sharedTables: SharedTable[];
  seams: Seam[];
  sharedTypes: SharedType[];
  crossDependencies: CrossDependency[];
  /** Foreign keys that cross module boundaries. Empty when no SQL schema was found. */
  crossForeignKeys: CrossForeignKey[];
  ambiguous: string[]; // type names that matched more than one declaration
  /** Maps a TypeNode id to its module name. */
  moduleOfType: Map<string, string>;
}

export function normalizeTable(target: string): string {
  const last = target.replace(/["`\[\]]/g, "").split(".").pop() ?? target;
  return last.toLowerCase();
}

const dirOf = (file: string) => file.split("/").slice(0, -1).join("/");

// ---------------------------------------------------------------- Louvain

type Adj = Map<number, number>[];

function addEdge(adj: Adj, a: number, b: number, w: number): void {
  adj[a].set(b, (adj[a].get(b) ?? 0) + w);
  if (a !== b) adj[b].set(a, (adj[b].get(a) ?? 0) + w);
}

/** Deterministic Louvain. Returns a community index per node. */
export function louvain(
  n: number,
  edges: [number, number, number][],
  /** Breaks exact ties between communities at the first level. Higher wins. */
  affinity?: (node: number, community: number, comm: number[]) => number,
): number[] {
  let adj: Adj = Array.from({ length: n }, () => new Map());
  for (const [a, b, w] of edges) {
    if (a === b) addEdge(adj, a, a, 2 * w);
    else addEdge(adj, a, b, w);
  }
  let membership = Array.from({ length: n }, (_, i) => i);

  for (let level = 0; level < 20; level++) {
    const size = adj.length;
    const k = adj.map((m) => [...m.values()].reduce((x, y) => x + y, 0));
    const m2 = k.reduce((x, y) => x + y, 0);
    if (m2 === 0) break;

    const comm = Array.from({ length: size }, (_, i) => i);
    const tot = [...k];
    let moved = false;

    for (let pass = 0; pass < 50; pass++) {
      let changed = false;
      for (let i = 0; i < size; i++) {
        const ci = comm[i];
        const toComm = new Map<number, number>();
        for (const [j, w] of adj[i]) {
          if (j === i) continue;
          toComm.set(comm[j], (toComm.get(comm[j]) ?? 0) + w);
        }
        tot[ci] -= k[i];
        const gain = (c: number) => (toComm.get(c) ?? 0) - (tot[c] * k[i]) / m2;
        let best = ci;
        let bestGain = gain(ci);
        for (const c of [...toComm.keys()].sort((a, b) => a - b)) {
          const g = gain(c);
          const tie = Math.abs(g - bestGain) <= TIE_TOLERANCE;
          if (g > bestGain + 1e-12 || (tie && level === 0 && affinity && affinity(i, c, comm) > affinity(i, best, comm))) {
            best = c;
            bestGain = Math.max(g, bestGain);
          }
        }
        tot[best] += k[i];
        if (best !== ci) {
          comm[i] = best;
          changed = true;
          moved = true;
        }
      }
      if (!changed) break;
    }
    if (!moved) break;

    const ids = [...new Set(comm)].sort((a, b) => a - b);
    const remap = new Map(ids.map((c, i) => [c, i]));
    membership = membership.map((c) => remap.get(comm[c])!);

    const next: Adj = Array.from({ length: ids.length }, () => new Map());
    for (let i = 0; i < size; i++) {
      for (const [j, w] of adj[i]) {
        const a = remap.get(comm[i])!;
        const b = remap.get(comm[j])!;
        next[a].set(b, (next[a].get(b) ?? 0) + w);
      }
    }
    adj = next;
  }
  return membership;
}

/**
 * Modularity maximisation splits sparse chains, for example controller to
 * service to repository, even when they are one unit. Merge two groups when the
 * weight between them is a large share of the smaller group's total coupling.
 */
export const MERGE_RATIO = 0.25;

/**
 * Two groups that each hold a table of their own are separate units of data
 * ownership, so a call between their services is a boundary, not a split chain.
 * They merge only when the coupling is much stronger. References between the
 * entities or tables themselves (JPA associations) are data-model coupling and
 * keep the lower ratio.
 */
export const MERGE_RATIO_OWNING_DATA = 0.5;

export function mergeWeakSplits(
  comm: number[],
  edges: [number, number, number][],
  options: {
    ratio?: number;
    owningDataRatio?: number;
    tableNodes?: Set<number>;
    entityNodes?: Set<number>;
  } = {},
): number[] {
  const ratio = options.ratio ?? MERGE_RATIO;
  const owningDataRatio = options.owningDataRatio ?? MERGE_RATIO_OWNING_DATA;
  const label = [...comm];
  for (;;) {
    const total = new Map<number, number>();
    const between = new Map<string, number>();
    const dataCoupled = new Set<string>();
    const dataNodes = new Set<number>([...(options.entityNodes ?? []), ...(options.tableNodes ?? [])]);
    for (const [a, b, w] of edges) {
      const ca = label[a];
      const cb = label[b];
      if (ca === cb) {
        total.set(ca, (total.get(ca) ?? 0) + w);
      } else {
        total.set(ca, (total.get(ca) ?? 0) + w);
        total.set(cb, (total.get(cb) ?? 0) + w);
        const key = ca < cb ? `${ca}|${cb}` : `${cb}|${ca}`;
        between.set(key, (between.get(key) ?? 0) + w);
        if (dataNodes.has(a) && dataNodes.has(b)) dataCoupled.add(key);
      }
    }
    const owns = new Set<number>();
    for (const t of options.tableNodes ?? []) owns.add(label[t]);
    let best: { a: number; b: number; r: number } | undefined;
    for (const [key, w] of [...between.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
      const [a, b] = key.split("|").map(Number);
      const r = w / Math.min(total.get(a)!, total.get(b)!);
      const needed = owns.has(a) && owns.has(b) && !dataCoupled.has(key) ? owningDataRatio : ratio;
      if (r >= needed && (!best || r > best.r + 1e-12)) best = { a, b, r };
    }
    if (!best) return label;
    for (let i = 0; i < label.length; i++) if (label[i] === best.b) label[i] = best.a;
  }
}

// ---------------------------------------------------------------- analysis

interface Graph {
  typeIndex: Map<string, number>; // TypeNode id -> node
  tableIndex: Map<string, number>; // normalized table -> node
  nodeCount: number;
  edges: [number, number, number][];
  ambiguous: Set<string>;
  /** Base types whose inheritance edges were left out of the clustering. */
  hubs: Map<string, Set<string>>; // hub type id -> ids of its subtypes
}

/** A base type needs at least this many distinct subtypes to count as a hub. */
export const HUB_MIN_SUBTYPES = 3;

export interface ResolvedDependency {
  d: Dependency;
  target: TypeNode;
}

/**
 * Matches each dependency's type name to a declared type. A name that matches
 * several types is resolved by directory when that is unambiguous, and
 * otherwise skipped and reported.
 */
export function resolveDependencies(model: CodebaseModel): {
  resolved: ResolvedDependency[];
  ambiguous: Set<string>;
} {
  const types = model.types ?? [];
  const typeById = new Map(types.map((t) => [t.id, t]));
  const bySimple = new Map<string, TypeNode[]>();
  for (const t of types) {
    const simple = t.name.split(".").pop()!;
    bySimple.set(simple, [...(bySimple.get(simple) ?? []), t]);
  }
  const resolved: ResolvedDependency[] = [];
  const ambiguous = new Set<string>();
  for (const d of model.dependencies ?? []) {
    const src = typeById.get(d.from);
    if (!src) continue;
    let target = d.toId ? typeById.get(d.toId) : undefined;
    if (!target) {
      const candidates = bySimple.get(d.to) ?? [];
      if (candidates.length === 1) target = candidates[0];
      else if (candidates.length > 1) {
        const sameDir = candidates.filter((c) => dirOf(c.ref.file) === dirOf(src.ref.file));
        if (sameDir.length === 1) target = sameDir[0];
        else ambiguous.add(d.to);
      }
    }
    if (!target || target.id === d.from) continue;
    resolved.push({ d, target });
  }
  return { resolved, ambiguous };
}

function buildGraph(model: CodebaseModel): Graph {
  const types = model.types ?? [];
  const typeIndex = new Map<string, number>();
  types.forEach((t, i) => typeIndex.set(t.id, i));
  const tableIndex = new Map<string, number>();
  let nodeCount = types.length;
  const edges: [number, number, number][] = [];

  const owned = new Set<string>();
  for (const x of [...model.endpoints, ...model.dataAccess, ...model.messaging]) {
    if (x.owner) owned.add(x.owner);
  }

  // Resolve every dependency once, then find hubs before weighting edges.
  const { resolved: resolvedDeps, ambiguous } = resolveDependencies(model);
  const resolved = resolvedDeps.map((r) => ({
    d: r.d,
    from: typeIndex.get(r.d.from)!,
    target: r.target,
  }));

  // A base class shared by many subtypes (BaseEntity, Person) says little about
  // which subtypes belong together, so its inheritance edges are not used.
  const subtypes = new Map<string, Set<string>>();
  for (const { d, target } of resolved) {
    if (d.kind !== "extends" && d.kind !== "implements") continue;
    const set = subtypes.get(target.id) ?? new Set<string>();
    set.add(d.from);
    subtypes.set(target.id, set);
  }
  const hubs = new Map<string, Set<string>>();
  for (const [id, set] of subtypes) {
    if (set.size >= HUB_MIN_SUBTYPES && !owned.has(id)) hubs.set(id, set);
  }

  for (const { d, from, target } of resolved) {
    if ((d.kind === "extends" || d.kind === "implements") && hubs.has(target.id)) continue;
    edges.push([from, typeIndex.get(target.id)!, DEPENDENCY_WEIGHT[d.kind]]);
  }

  const tableNode = (key: string) => {
    let i = tableIndex.get(key);
    if (i === undefined) {
      i = nodeCount++;
      tableIndex.set(key, i);
    }
    return i;
  };
  for (const a of model.dataAccess) {
    const from = a.owner ? typeIndex.get(a.owner) : undefined;
    if (from === undefined) continue;
    const key = (a.kind === "stored-procedure" ? "proc:" : "") + normalizeTable(a.target);
    // Access inside a stored procedure or view is reported as shared table use and counts for ownership,
    // but it does not pull types together. Linking it into the graph made small examples flip between
    // groupings, and a procedure body says less about which code belongs together than code that names the table.
    if (a.via) continue;
    edges.push([from, tableNode(key), TABLE_WEIGHT[a.operation]]);
  }
  // Foreign keys are deliberately not edges. Legacy schemas link almost every table to another, so using them
  // to cluster joins all modules into one. They are reported as cross-module links instead.
  return { typeIndex, tableIndex, nodeCount, edges, ambiguous, hubs };
}

export function analyzeBoundaries(model: CodebaseModel): BoundaryAnalysis {
  const types = model.types ?? [];
  if (!types.length) {
    return {
      graphBased: false,
      modules: [],
      sharedTables: [],
      seams: [],
      sharedTypes: [],
      crossDependencies: [],
      crossForeignKeys: [],
      ambiguous: [],
      moduleOfType: new Map(),
    };
  }

  const moduleOf = makeModuleNamer(types.map((t) => t.ref.file));
  const g = buildGraph(model);
  const entityNodes = new Set<number>();
  for (const d of model.dataAccess) {
    const i = d.kind === "jpa-entity" && d.owner ? g.typeIndex.get(d.owner) : undefined;
    if (i !== undefined) entityNodes.add(i);
  }
  // When a type is pulled equally toward two groups, the one that already holds more of its folder wins.
  const nodeDir = types.map((t) => dirOf(t.ref.file));
  const sameFolder = (node: number, community: number, comm: number[]) => {
    if (node >= nodeDir.length) return 0;
    let n = 0;
    for (let j = 0; j < nodeDir.length; j++) if (j !== node && comm[j] === community && nodeDir[j] === nodeDir[node]) n++;
    return n;
  };
  const comm = mergeWeakSplits(louvain(g.nodeCount, g.edges, sameFolder), g.edges, {
    tableNodes: new Set(g.tableIndex.values()),
    entityNodes,
  });
  const connected = new Set<number>();
  for (const [a, b] of g.edges) {
    connected.add(a);
    connected.add(b);
  }

  // Types with no detected edges join the group that already holds most of
  // their directory, otherwise the package folder heuristic groups them.
  const groupOfNode = comm.map((c) => `c${c}`);
  const typeAt = (i: number) => types[i];
  const dirVotes = new Map<string, Map<string, number>>();
  types.forEach((t, i) => {
    if (!connected.has(i)) return;
    const dir = dirOf(t.ref.file);
    const votes = dirVotes.get(dir) ?? new Map<string, number>();
    votes.set(groupOfNode[i], (votes.get(groupOfNode[i]) ?? 0) + 1);
    dirVotes.set(dir, votes);
  });
  types.forEach((t, i) => {
    if (connected.has(i)) return;
    const votes = dirVotes.get(dirOf(t.ref.file));
    if (votes) {
      const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      groupOfNode[i] = best[0];
    } else {
      groupOfNode[i] = `pkg:${moduleOf(t.ref.file)}`;
    }
  });

  // Collect members per group.
  const members = new Map<string, { types: number[]; tables: string[] }>();
  const slot = (id: string) => {
    let m = members.get(id);
    if (!m) members.set(id, (m = { types: [], tables: [] }));
    return m;
  };
  types.forEach((_, i) => slot(groupOfNode[i]).types.push(i));
  for (const [table, idx] of g.tableIndex) slot(groupOfNode[idx]).tables.push(table);

  // Name groups. Drop groups that hold no findings of their own.
  const touched = new Set<number>();
  for (const x of [...model.endpoints, ...model.dataAccess, ...model.messaging]) {
    const i = x.owner ? g.typeIndex.get(x.owner) : undefined;
    if (i !== undefined) touched.add(i);
  }

  const groups = [...members.entries()]
    .map(([id, m]) => ({ id, ...m }))
    .filter((m) => m.types.some((i) => touched.has(i)))
    .sort((a, b) => b.types.length - a.types.length || a.id.localeCompare(b.id));

  const topPackage = (m: { types: number[] }) => {
    const counts = new Map<string, number>();
    for (const i of m.types) {
      const p = moduleOf(typeAt(i).ref.file);
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const [name, n] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return { name, majority: n * 2 > m.types.length };
  };
  const accessCount = new Map<string, number>();
  for (const a of model.dataAccess) {
    const k = normalizeTable(a.target);
    accessCount.set(k, (accessCount.get(k) ?? 0) + 1);
  }
  const topTable = (tables: string[]) =>
    tables
      .filter((t) => !t.startsWith("proc:"))
      .sort((a, b) => (accessCount.get(b) ?? 0) - (accessCount.get(a) ?? 0) || a.length - b.length || a.localeCompare(b))[0];

  const packageUse = new Map<string, number>();
  for (const m of groups) {
    const p = topPackage(m);
    if (p.majority) packageUse.set(p.name, (packageUse.get(p.name) ?? 0) + 1);
  }
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const m of groups) {
    const p = topPackage(m);
    let name =
      p.majority && packageUse.get(p.name) === 1 ? p.name : (topTable(m.tables) ?? p.name);
    const base = name;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    names.set(m.id, name);
  }

  const moduleOfType = new Map<string, string>();
  for (const m of groups) for (const i of m.types) moduleOfType.set(typeAt(i).id, names.get(m.id)!);
  // Types in dropped groups (no findings) still resolve to a name for lookups.
  types.forEach((t, i) => {
    if (!moduleOfType.has(t.id)) moduleOfType.set(t.id, names.get(groupOfNode[i]) ?? moduleOf(t.ref.file));
  });

  const moduleOfNode = (i: number) => names.get(groupOfNode[i]);
  const internal = new Map<string, number>();
  const external = new Map<string, number>();
  const cross = new Map<string, CrossDependency>();
  for (const [a, b, w] of g.edges) {
    const ma = moduleOfNode(a);
    const mb = moduleOfNode(b);
    if (!ma || !mb) continue;
    if (ma === mb) internal.set(ma, (internal.get(ma) ?? 0) + w);
    else {
      external.set(ma, (external.get(ma) ?? 0) + w);
      external.set(mb, (external.get(mb) ?? 0) + w);
      if (a < types.length && b < types.length) {
        const key = `${ma}>${mb}`;
        const entry = cross.get(key) ?? { from: ma, to: mb, weight: 0, examples: [] };
        entry.weight += w;
        const ex = `${typeAt(a).name} -> ${typeAt(b).name}`;
        if (entry.examples.length < 3 && !entry.examples.includes(ex)) entry.examples.push(ex);
        cross.set(key, entry);
      }
    }
  }

  const sharedTypes: SharedType[] = [];
  for (const [id, subs] of g.hubs) {
    const mods = [...new Set([...subs].map((t) => moduleOfType.get(t)).filter((m): m is string => !!m))].sort();
    sharedTypes.push({ name: types[g.typeIndex.get(id)!].name, dependents: subs.size, modules: mods });
  }
  sharedTypes.sort((a, b) => b.dependents - a.dependents || a.name.localeCompare(b.name));

  const modules: BoundaryModule[] = groups.map((m) => ({
    name: names.get(m.id)!,
    types: m.types.map((i) => typeAt(i).name).sort(),
    typeIds: m.types.map((i) => typeAt(i).id),
    tables: [...m.tables].sort(),
    internalWeight: internal.get(names.get(m.id)!) ?? 0,
    externalWeight: external.get(names.get(m.id)!) ?? 0,
  }));

  // Shared tables: touched from more than one module.
  const sharedTables: SharedTable[] = [];
  for (const [table, idx] of g.tableIndex) {
    const owner = moduleOfNode(idx);
    const access = model.dataAccess
      .filter((a) => (a.kind === "stored-procedure" ? "proc:" : "") + normalizeTable(a.target) === table)
      .map((a) => ({
        module: a.owner ? (moduleOfType.get(a.owner) ?? moduleOf(a.ref.file)) : moduleOf(a.ref.file),
        operation: a.operation,
        via: a.via,
        file: a.ref.file,
        line: a.ref.line,
      }));
    const mods = [...new Set(access.map((a) => a.module))];
    if (mods.length > 1 && owner) {
      sharedTables.push({ table: table.replace(/^proc:/, ""), owner, modules: mods, access });
    }
  }
  sharedTables.sort((a, b) => b.modules.length - a.modules.length || a.table.localeCompare(b.table));

  // Messaging seams: a destination produced in one module and consumed in another.
  const seams: Seam[] = [];
  const modOf = (x: { owner?: string; ref: { file: string } }) =>
    x.owner ? (moduleOfType.get(x.owner) ?? moduleOf(x.ref.file)) : moduleOf(x.ref.file);
  for (const p of model.messaging.filter((x) => x.role === "producer")) {
    for (const c of model.messaging.filter((x) => x.role === "consumer" && x.destination === p.destination)) {
      const from = modOf(p);
      const to = modOf(c);
      if (from !== to && !seams.some((s) => s.destination === p.destination && s.from === from && s.to === to)) {
        seams.push({ destination: p.destination, technology: p.technology, from, to });
      }
    }
  }

  const crossForeignKeys: CrossForeignKey[] = [];
  for (const t of model.schemaTables ?? []) {
    const fi = g.tableIndex.get(normalizeTable(t.name));
    const fromModule = fi === undefined ? undefined : moduleOfNode(fi);
    if (!fromModule) continue;
    for (const fk of t.foreignKeys) {
      const ti = g.tableIndex.get(normalizeTable(fk.refTable));
      const toModule = ti === undefined ? undefined : moduleOfNode(ti);
      if (!toModule || toModule === fromModule) continue;
      crossForeignKeys.push({
        table: t.name,
        refTable: fk.refTable,
        columns: fk.columns,
        fromModule,
        toModule,
        constraint: fk.name,
        file: t.ref.file,
        line: t.ref.line,
      });
    }
  }
  crossForeignKeys.sort(
    (a, b) => a.fromModule.localeCompare(b.fromModule) || a.table.localeCompare(b.table) || a.refTable.localeCompare(b.refTable),
  );

  return {
    graphBased: true,
    modules,
    sharedTables,
    seams,
    sharedTypes,
    crossDependencies: [...cross.values()].sort((a, b) => b.weight - a.weight),
    crossForeignKeys,
    ambiguous: [...g.ambiguous].sort(),
    moduleOfType,
  };
}
