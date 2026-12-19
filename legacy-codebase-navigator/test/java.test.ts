import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { renderRequirements } from "../src/generate/requirements.js";
import { renderStories } from "../src/generate/stories.js";

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/java-sample");

test("java analyzer finds endpoints, data access and messaging", async () => {
  const m = await scanCodebase(fixture);
  const eps = m.endpoints.map((e) => `${e.method} ${e.path}`).sort();
  assert.deepEqual(eps, ["GET /api/orders/{id}", "POST /api/orders"]);
  assert.ok(m.dataAccess.some((d) => d.kind === "jpa-entity" && d.target === "ORDERS"));
  assert.ok(m.dataAccess.some((d) => d.kind === "sql" && d.target === "orders" && d.operation === "write"));
  assert.ok(m.dataAccess.some((d) => d.kind === "stored-procedure" && d.target === "recalc_order_totals"));
  assert.ok(m.messaging.some((x) => x.role === "producer" && x.destination === "orders.created"));
  assert.ok(m.messaging.some((x) => x.role === "consumer" && x.destination === "payments.settled"));
});

test("generators produce cited output", async () => {
  const m = await scanCodebase(fixture);
  assert.match(renderRequirements(m, "orders"), /REQ-ORDERS-001/);
  assert.match(renderStories(m, "orders"), /Preserve GET \/api\/orders\/\{id\}/);
});
