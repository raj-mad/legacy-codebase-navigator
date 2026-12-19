import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/java-advanced",
);

test("multi-line annotations are parsed", async () => {
  const m = await scanCodebase(fixture);
  const eps = m.endpoints.map((e) => `${e.method} ${e.path}`).sort();
  assert.deepEqual(eps, [
    "GET /api/v2/invoices/by-number/{number}",
    "GET /api/v2/invoices/{id}",
    "POST /api/inner/ping",
    "POST /api/v2/invoices/{id}/pay",
  ]);
  const consumers = m.messaging
    .filter((x) => x.role === "consumer")
    .map((x) => x.destination)
    .sort();
  assert.deepEqual(consumers, ["invoice.created", "invoice.voided"]);
});

test("string constants resolve in producers", async () => {
  const m = await scanCodebase(fixture);
  assert.ok(
    m.messaging.some(
      (x) => x.role === "producer" && x.technology === "kafka" && x.destination === "invoice.paid",
    ),
  );
});

test("SQL text blocks and concatenated literals are analyzed", async () => {
  const m = await scanCodebase(fixture);
  const sql = m.dataAccess.filter((d) => d.kind === "sql");
  const read = sql.filter((d) => d.operation === "read").map((d) => d.target).sort();
  assert.deepEqual(read, ["customers", "invoices"]);
  assert.ok(sql.some((d) => d.target === "invoice_audit" && d.operation === "write"));
  assert.ok(sql.some((d) => d.target === "invoice_lines" && d.operation === "write"));
  assert.ok(
    m.dataAccess.some((d) => d.kind === "stored-procedure" && d.target === "close_invoice_period"),
  );
  // Plain prose that mentions update or call must not be treated as SQL.
  assert.ok(!sql.some((d) => d.target === "the"));
});

test("inner classes are found with qualified names", async () => {
  const m = await scanCodebase(fixture);
  const names = m.components.map((c) => c.name).sort();
  assert.ok(names.includes("BillingModule"));
  assert.ok(names.includes("BillingModule.LineItem"));
  assert.ok(names.includes("BillingModule.InnerController"));
  assert.ok(names.includes("BillingModule.InnerController.Deeper.Audit"));
  assert.ok(m.dataAccess.some((d) => d.kind === "jpa-entity" && d.target === "LINE_ITEM"));
  assert.ok(
    m.dataAccess.some((d) => d.kind === "stored-procedure" && d.target === "refresh_totals"),
  );
  const inner = m.endpoints.find((e) => e.path === "/api/inner/ping");
  assert.equal(inner?.controller, "BillingModule.InnerController");
});

test("every finding has a file:line citation", async () => {
  const m = await scanCodebase(fixture);
  const all = [...m.components, ...m.endpoints, ...m.dataAccess, ...m.messaging];
  for (const f of all) {
    assert.ok(f.ref.file.endsWith(".java"));
    assert.ok(f.ref.line >= 1);
  }
});
