import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeBoundaries, louvain, mergeWeakSplits } from "../src/generate/graph.js";
import { groupByModule } from "../src/generate/modules.js";
import { renderBoundaries } from "../src/generate/requirements.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/java-coupling",
);

test("dependencies are recorded from fields, constructors, generics and new", async () => {
  const m = await scanCodebase(fixture);
  const name = (id: string) => m.types.find((t) => t.id === id)?.name;
  const has = (from: string, to: string, kind: string) =>
    m.dependencies.some((d) => name(d.from) === from && d.to === to && d.kind === kind);
  assert.ok(has("OrderController", "OrderService", "constructor"));
  assert.ok(has("CustomerController", "CustomerService", "field"));
  assert.ok(has("OrderService", "LegacyPricing", "creates"));
  assert.ok(has("CustomerRepository", "Customer", "generic"));
  for (const d of m.dependencies) assert.ok(d.ref.line >= 1);
});

test("findings carry the type that owns them", async () => {
  const m = await scanCodebase(fixture);
  const owner = (id?: string) => m.types.find((t) => t.id === id)?.name;
  const pricing = m.dataAccess.find((d) => d.target === "price_rules");
  assert.equal(owner(pricing?.owner), "LegacyPricing");
  const listener = m.messaging.find((x) => x.role === "consumer");
  assert.equal(owner(listener?.owner), "CustomerService");
});

test("one package folder splits into two modules by coupling", async () => {
  const m = await scanCodebase(fixture);
  const result = analyzeBoundaries(m);
  const names = result.modules.map((x) => x.name).sort();
  assert.deepEqual(names, ["customers", "orders"]);

  const orders = result.modules.find((x) => x.name === "orders")!;
  const customers = result.modules.find((x) => x.name === "customers")!;
  assert.ok(orders.types.includes("OrderController"));
  assert.ok(orders.types.includes("OrderRepository"));
  // A plain class reached through "new" joins the module that uses it.
  assert.ok(orders.types.includes("LegacyPricing"));
  assert.ok(customers.types.includes("CustomerController"));
  assert.ok(customers.types.includes("Customer"));
  assert.ok(!customers.types.includes("OrderService"));
});

test("shared tables and messaging seams are reported", async () => {
  const result = analyzeBoundaries(await scanCodebase(fixture));
  const shared = result.sharedTables.find((t) => t.table === "customers");
  assert.ok(shared);
  assert.deepEqual([...shared.modules].sort(), ["customers", "orders"]);
  assert.ok(!result.sharedTables.some((t) => t.table === "orders"));

  const seam = result.seams.find((s) => s.destination === "order.placed");
  assert.equal(seam?.from, "orders");
  assert.equal(seam?.to, "customers");
});

test("generators group findings by the coupling-based modules", async () => {
  const m = await scanCodebase(fixture);
  const mods = groupByModule(m);
  assert.deepEqual([...mods.keys()].sort(), ["customers", "orders"]);
  assert.deepEqual(
    mods.get("orders")!.endpoints.map((e) => e.path),
    ["/orders/{id}"],
  );
  const text = renderBoundaries(m);
  assert.match(text, /Shared tables/);
  assert.match(text, /order\.placed/);
});

test("louvain separates two cliques joined by one weak edge", () => {
  const edges: [number, number, number][] = [
    [0, 1, 3], [1, 2, 3], [0, 2, 3],
    [3, 4, 3], [4, 5, 3], [3, 5, 3],
    [2, 3, 0.5],
  ];
  const comm = mergeWeakSplits(louvain(6, edges), edges);
  assert.equal(comm[0], comm[1]);
  assert.equal(comm[1], comm[2]);
  assert.equal(comm[3], comm[4]);
  assert.equal(comm[4], comm[5]);
  assert.notEqual(comm[0], comm[3]);
});

test("a controller to service to repository chain stays one module", () => {
  // Modularity alone splits a chain. The merge step must put it back together.
  const edges: [number, number, number][] = [
    [0, 1, 4], [1, 2, 3], [2, 3, 4], [3, 4, 2], [4, 5, 3],
  ];
  const comm = mergeWeakSplits(louvain(6, edges), edges);
  assert.equal(new Set(comm).size, 1);
});

test("a single-service app is not over-split", async () => {
  const m = await scanCodebase(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/java-sample"),
  );
  assert.deepEqual(analyzeBoundaries(m).modules.map((x) => x.name), ["orders"]);
});

test("models without type information fall back to package folders", async () => {
  const m = await scanCodebase(fixture);
  const old = { ...m, types: [], dependencies: [] };
  assert.equal(analyzeBoundaries(old).graphBased, false);
  assert.deepEqual([...groupByModule(old).keys()], ["shop"]);
  assert.match(renderBoundaries(old), /package folder/);
});
