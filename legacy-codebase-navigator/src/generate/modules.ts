import type { CodebaseModel, DataAccess, Endpoint, MessagingLink } from "../types.js";

export interface ModuleSlice {
  name: string;
  components: CodebaseModel["components"];
  endpoints: Endpoint[];
  dataAccess: DataAccess[];
  messaging: MessagingLink[];
}

/**
 * Heuristic module name from a file path: strip src/main/java and the
 * reverse-domain prefix (com/acme/app), then take the next folder.
 * Placeholder for real clustering (dependency graph, shared tables).
 */
export function moduleOf(file: string): string {
  let parts = file.split("/").slice(0, -1);
  const javaIdx = parts.indexOf("java");
  if (javaIdx >= 0) parts = parts.slice(javaIdx + 1);
  if (parts.length && /^(com|org|net|io|edu)$/.test(parts[0])) parts = parts.slice(2);
  return parts[0] ?? "root";
}

export function groupByModule(model: CodebaseModel): Map<string, ModuleSlice> {
  const map = new Map<string, ModuleSlice>();
  const slice = (name: string): ModuleSlice => {
    let s = map.get(name);
    if (!s) {
      s = { name, components: [], endpoints: [], dataAccess: [], messaging: [] };
      map.set(name, s);
    }
    return s;
  };
  for (const c of model.components) slice(moduleOf(c.ref.file)).components.push(c);
  for (const e of model.endpoints) slice(moduleOf(e.ref.file)).endpoints.push(e);
  for (const d of model.dataAccess) slice(moduleOf(d.ref.file)).dataAccess.push(d);
  for (const m of model.messaging) slice(moduleOf(m.ref.file)).messaging.push(m);
  return map;
}

export const cite = (r: { file: string; line: number }) => `${r.file}:${r.line}`;
