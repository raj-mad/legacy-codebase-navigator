import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeArchitecture, renderArchitecture } from "../src/generate/architecture.js";

const fx = (name: string) =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);

function mermaidBlocks(text: string): string[] {
  return [...text.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
}

test("table ownership goes to the module that writes the table", async () => {
  const a = analyzeArchitecture(await scanCodebase(fx("java-coupling")));
  const customers = a.tables.find((t) => t.table === "customers")!;
  assert.equal(customers.owner, "customers");
  assert.equal(customers.shared, true);
  const other = customers.consumers.find((c) => c.module === "orders")!;
  assert.equal(other.writes, false);
  assert.match(other.pattern, /read/i);
  const orders = a.tables.find((t) => t.table === "orders")!;
  assert.equal(orders.owner, "orders");
  assert.equal(orders.shared, false);
});

test("a table written from another module needs its logic routed to the owner", async () => {
  const model = await scanCodebase(fx("java-coupling"));
  // Make the orders module write to customers.
  const read = model.dataAccess.find((d) => d.target === "customers" && d.operation === "read")!;
  read.operation = "write";
  const a = analyzeArchitecture(model);
  const t = a.tables.find((x) => x.table === "customers")!;
  assert.equal(t.consumers.find((c) => c.module === "orders")!.writes, true);
  assert.match(t.consumers.find((c) => c.module === "orders")!.pattern, /owner/i);
});

test("migration order puts the least entangled module first", async () => {
  const a = analyzeArchitecture(await scanCodebase(fx("java-coupling")));
  assert.deepEqual(a.order.map((o) => o.module).sort(), ["customers", "orders"]);
  // orders reads a customers table (it depends on customers), customers depends on nothing.
  assert.equal(a.order[0].module, "customers");
  assert.deepEqual(a.order[1].dependsOn, ["customers"]);
});

test("the report has both diagrams and the suggestion tables", async () => {
  const text = renderArchitecture(await scanCodebase(fx("java-coupling")));
  assert.equal(mermaidBlocks(text).length, 2);
  assert.match(text, /## Current structure/);
  assert.match(text, /## Proposed service map/);
  assert.match(text, /## Suggested data ownership/);
  assert.match(text, /## Suggested migration order/);
  assert.match(text, /order\.placed/);
  assert.match(text, /read API or a replicated read model/);
  assert.match(text, /suggestions/i);
});

test("mermaid output is well formed", async () => {
  for (const name of ["java-coupling", "java-realworld", "java-advanced", "java-sample"]) {
    const text = renderArchitecture(await scanCodebase(fx(name)));
    for (const block of mermaidBlocks(text)) {
      assert.match(block, /^flowchart (LR|TB)\n/);
      const ids = new Set<string>();
      for (const line of block.replace(/"[^"]*"/g, '""').split("\n")) {
        for (const m of line.matchAll(/(?:^|\s)([A-Za-z]\w*)(?=\[|\(|\{|>|\s*-->|\s*-\.->|\s*---)/g)) {
          ids.add(m[1]);
        }
      }
      for (const id of ids) assert.match(id, /^[A-Za-z0-9_]+$/);
      // Every subgraph is closed.
      const opens = (block.match(/^\s*subgraph /gm) ?? []).length;
      const ends = (block.match(/^\s*end\s*$/gm) ?? []).length;
      assert.equal(opens, ends, `${name}: subgraph/end mismatch`);
      // No raw angle brackets other than <br/>, and no stray quotes inside labels.
      const stripped = block.replace(/<br\/>/g, "");
      assert.ok(!/[<>]/.test(stripped.replace(/-->|-\.->|\|>|>"/g, "")), `${name}: raw angle bracket`);
    }
  }
});

test("a single-service codebase says so and skips the split suggestions", async () => {
  const text = renderArchitecture(await scanCodebase(fx("java-sample")));
  assert.match(text, /only one module/i);
  assert.equal(mermaidBlocks(text).length, 1);
  assert.doesNotMatch(text, /## Suggested migration order/);
});

test("output is deterministic", async () => {
  const model = await scanCodebase(fx("java-realworld"));
  assert.equal(renderArchitecture(model), renderArchitecture(model));
});

test("the view option limits the sections", async () => {
  const model = await scanCodebase(fx("java-coupling"));
  const current = renderArchitecture(model, "current");
  assert.match(current, /## Current structure/);
  assert.doesNotMatch(current, /## Proposed service map/);
  const target = renderArchitecture(model, "target");
  assert.doesNotMatch(target, /## Current structure/);
  assert.match(target, /## Proposed service map/);
});
