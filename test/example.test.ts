import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeArchitecture } from "../src/generate/architecture.js";
import { boundariesOf } from "../src/generate/modules.js";
import { buildExample, exampleDir, root, START, END } from "../scripts/example.js";

const lf = (s: string) => s.replace(/\r\n/g, "\n");

test("the legacy shop splits into six modules", async () => {
  const model = await scanCodebase(exampleDir);
  const a = analyzeArchitecture(model);
  assert.deepEqual([...a.modules].sort(), [
    "billing", "customer", "inventory", "order", "report", "shipping",
  ]);
  // The order logic stays with its data and does not collapse into another module.
  const order = boundariesOf(model).modules.find((m) => m.name === "order")!;
  for (const t of ["OrderController", "OrderService", "OrderDao", "Order", "OrderLine"]) {
    assert.ok(order.types.includes(t), t);
  }
});

test("the legacy problems are found", async () => {
  const model = await scanCodebase(exampleDir);
  const a = analyzeArchitecture(model);

  // Billing writes to the customers table directly.
  const customers = a.tables.find((t) => t.table === "customers")!;
  assert.equal(customers.owner, "customer");
  const billing = customers.consumers.find((c) => c.module === "billing")!;
  assert.equal(billing.writes, true);
  assert.match(billing.pattern, /owner/i);

  // The nightly report reads tables from four other modules.
  const reportReads = a.tables.filter((t) => t.consumers.some((c) => c.module === "report"));
  assert.deepEqual(reportReads.map((t) => t.table).sort(), ["customers", "invoices", "orders", "shipments"]);

  // Direct calls and JMS seams.
  assert.ok(a.calls.some((c) => c.from === "order" && c.to === "customer"));
  assert.ok(a.calls.some((c) => c.from === "order" && c.to === "inventory"));
  assert.deepEqual(
    a.seams.map((s) => `${s.from}>${s.to}:${s.destination}`).sort(),
    ["billing>shipping:invoice.created", "order>billing:order.placed", "order>inventory:order.cancelled"],
  );

  // Stored procedures are tracked as owned data.
  assert.ok(a.tables.some((t) => t.kind === "procedure" && t.table === "sp_credit_check" && t.owner === "customer"));
  assert.ok(a.tables.some((t) => t.kind === "procedure" && t.table === "sp_reserve_stock" && t.owner === "inventory"));

  // The shared base entity is reported, not used to glue modules together.
  assert.ok(boundariesOf(model).sharedTypes.some((t) => t.name === "BaseEntity"));
});

test("migration order ends with the report and calls out the circular dependencies", async () => {
  const a = analyzeArchitecture(await scanCodebase(exampleDir));
  assert.equal(a.order[a.order.length - 1].module, "report");
  // sp_credit_check reads invoices, so customer and billing depend on each other.
  const customer = a.order.find((o) => o.module === "customer")!;
  assert.match(customer.note, /Circular with billing/);
  const inventory = a.order.find((o) => o.module === "inventory")!;
  assert.match(inventory.note, /Circular with order/);
});

test("the committed example report is up to date", async () => {
  const { report } = await buildExample();
  const committed = lf(await fs.readFile(path.join(exampleDir, "ARCHITECTURE.md"), "utf8"));
  assert.equal(committed, report + "\n", "Run npm run example to regenerate");
});

test("the README shows the current generated diagrams", async () => {
  const { readmeBlock } = await buildExample();
  const readme = lf(await fs.readFile(path.join(root, "README.md"), "utf8"));
  const block = readme.slice(readme.indexOf(START), readme.indexOf(END) + END.length);
  assert.equal(block, readmeBlock, "Run npm run example to regenerate");
  assert.equal((block.match(/```mermaid/g) ?? []).length, 2);
});
