import type { CodebaseModel, DataAccess, Endpoint, MessagingLink } from "../types.js";
import { analyzeBoundaries, type BoundaryAnalysis } from "./graph.js";
import { makeModuleNamer } from "./packages.js";

export { moduleOf } from "./packages.js";

export interface ModuleSlice {
  name: string;
  components: CodebaseModel["components"];
  endpoints: Endpoint[];
  dataAccess: DataAccess[];
  messaging: MessagingLink[];
}

const analysisCache = new WeakMap<CodebaseModel, BoundaryAnalysis>();

/** Coupling-based analysis, computed once per model. */
export function boundariesOf(model: CodebaseModel): BoundaryAnalysis {
  let a = analysisCache.get(model);
  if (!a) {
    a = analyzeBoundaries(model);
    analysisCache.set(model, a);
  }
  return a;
}

/**
 * Groups findings into modules. Uses the dependency and shared-table graph when
 * the model has type information, and the package folder otherwise.
 */
export function groupByModule(model: CodebaseModel): Map<string, ModuleSlice> {
  const analysis = boundariesOf(model);
  const typeOfComponent = new Map<string, string>();
  for (const t of model.types ?? []) if (t.componentId) typeOfComponent.set(t.componentId, t.id);
  const packageName = makeModuleNamer(
    [...model.components, ...model.endpoints, ...model.dataAccess, ...model.messaging].map(
      (x) => x.ref.file,
    ),
  );
  const nameFor = (owner: string | undefined, file: string): string =>
    (analysis.graphBased && owner ? analysis.moduleOfType.get(owner) : undefined) ??
    packageName(file);

  const map = new Map<string, ModuleSlice>();
  const slice = (name: string): ModuleSlice => {
    let s = map.get(name);
    if (!s) {
      s = { name, components: [], endpoints: [], dataAccess: [], messaging: [] };
      map.set(name, s);
    }
    return s;
  };
  for (const c of model.components)
    slice(nameFor(typeOfComponent.get(c.id), c.ref.file)).components.push(c);
  for (const e of model.endpoints) slice(nameFor(e.owner, e.ref.file)).endpoints.push(e);
  for (const d of model.dataAccess) slice(nameFor(d.owner, d.ref.file)).dataAccess.push(d);
  for (const m of model.messaging) slice(nameFor(m.owner, m.ref.file)).messaging.push(m);
  return map;
}

export const cite = (r: { file: string; line: number }) => `${r.file}:${r.line}`;
