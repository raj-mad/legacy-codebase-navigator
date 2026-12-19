import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeArchitecture } from "../src/generate/architecture.js";
import { boundariesOf } from "../src/generate/modules.js";
import { renderRequirements } from "../src/generate/requirements.js";
import type { CodebaseModel } from "../src/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const shop = path.join(here, "fixtures", "rust-shop");
const frameworks = path.join(here, "fixtures", "rust-frameworks");

const eps = (m: CodebaseModel) => m.endpoints.map((e) => `${e.method} ${e.path}`).sort();
const data = (m: CodebaseModel) =>
  m.dataAccess.map((d) => `${d.kind} ${d.target} ${d.operation} ${d.ref.file}`).sort();

test("rust: routes from attributes, scopes, resources and handlers registered in another file", async () => {
  const m = await scanCodebase(shop);
  assert.deepEqual(eps(m), [
    "GET /api/customers/{id}",
    "GET /api/orders/{id}",
    "GET /health",
    "GET /invoices/{order_id}",
    "POST /api/orders",
  ]);
  // #[get("/never-an-endpoint")] sits in a cfg(test) module.
  assert.ok(!m.endpoints.some((e) => e.path.includes("never")));

  // A route registered in main.rs belongs to the module of the handler it names.
  const customer = m.endpoints.find((e) => e.handler === "get_customer")!;
  const owner = m.types.find((t) => t.id === customer.owner)!;
  assert.equal(owner.ref.file, "src/customers/handlers.rs");
  assert.equal(customer.controller, "customers::handlers");
});

test("rust: sql in strings and macros, diesel tables, entity attributes, test code skipped", async () => {
  const m = await scanCodebase(shop);
  const d = data(m);
  assert.ok(d.includes("sql orders read src/orders/repo.rs"));
  assert.ok(d.includes("sql orders write src/orders/repo.rs"));
  assert.ok(d.includes("sql order_lines write src/orders/repo.rs")); // inside sqlx::query!(...)
  assert.ok(d.includes("sql customers read src/customers/repo.rs")); // customers::table.find(..)
  assert.ok(d.includes("sql customers write src/customers/repo.rs")); // diesel::update(customers::table..)
  assert.ok(d.includes("sql customers write src/billing/invoicing.rs"));
  assert.ok(d.includes("jpa-entity customers unknown src/customers/model.rs")); // #[diesel(table_name = customers)]
  assert.ok(d.includes("jpa-entity order_lines unknown src/orders/model.rs"));
  assert.ok(!d.some((x) => x.includes("DELETE") || (x.startsWith("sql orders write") && x.endsWith("tests"))));
  // The DELETE FROM orders in the cfg(test) module is not counted.
  assert.equal(m.dataAccess.filter((x) => x.target === "orders" && x.operation === "write").length, 2);
});

test("rust: diesel table! macros and joinable! become schema tables, merged with SQL migrations", async () => {
  const m = await scanCodebase(shop);
  const customers = m.schemaTables!.find((t) => t.name === "customers")!;
  assert.deepEqual(customers.columns.map((c) => c.name), ["id", "name", "balance", "nickname"]);
  assert.equal(customers.columns.find((c) => c.name === "nickname")!.nullable, true);
  assert.deepEqual(customers.primaryKey, ["id"]);
  const lines = m.schemaTables!.find((t) => t.name === "order_lines")!;
  assert.deepEqual(lines.foreignKeys.map((f) => f.refTable).sort(), ["customers", "orders"]);
  assert.ok(m.languages.sql === 1 && m.languages.rust > 10);
});

test("rust: kafka producers and consumers, with constants folded", async () => {
  const m = await scanCodebase(shop);
  const msgs = m.messaging.map((x) => `${x.role} ${x.technology} ${x.destination} ${x.ref.file}`).sort();
  assert.deepEqual(msgs, [
    "consumer kafka order.placed src/billing/invoicing.rs",
    "producer kafka invoice.created src/billing/invoicing.rs",
    "producer kafka order.placed src/orders/events.rs",
  ]);
});

test("rust: components, and structs and enums become types with dependencies", async () => {
  const m = await scanCodebase(shop);
  const kinds = Object.fromEntries(m.components.map((c) => [c.name, c.kind]));
  assert.equal(kinds.Customer, "entity");
  assert.equal(kinds.Order, "entity"); // derive(sqlx::FromRow)
  assert.equal(kinds.OrderService, "service");
  assert.equal(kinds.OrderRepo, "repository");
  const names = m.types.map((t) => t.name);
  for (const n of ["Order", "OrderService", "CustomerRepo", "Invoice"]) assert.ok(names.includes(n), n);
  const service = m.types.find((t) => t.name === "OrderService")!;
  const deps = m.dependencies.filter((d) => d.from === service.id).map((d) => `${d.kind}:${d.to}`);
  assert.ok(deps.includes("field:CustomerRepo"));
  assert.ok(deps.includes("field:OrderRepo"));
});

test("rust: the shop splits by coupling and the legacy problems show up", async () => {
  const m = await scanCodebase(shop);
  const b = boundariesOf(m);
  const mod = (name: string) => b.modules.find((x) => x.name === name)!;
  for (const name of ["orders", "customers", "billing"]) assert.ok(mod(name), name);
  assert.ok(mod("orders").types.includes("OrderService"));
  assert.ok(mod("billing").types.includes("InvoiceService"));
  assert.ok(mod("billing").types.includes("InvoiceRepo"));
  assert.ok(mod("customers").types.includes("CustomerRepo"));

  const a = analyzeArchitecture(m);
  // Billing writes to the customers table that the customer module owns.
  const customers = a.tables.find((t) => t.table === "customers")!;
  assert.equal(customers.owner, "customers");
  assert.ok(customers.consumers.find((c) => c.module === "billing")!.writes);
  // order.placed is produced by orders and consumed by billing.
  assert.ok(b.seams.some((s) => s.destination === "order.placed" && s.from === "orders" && s.to === "billing"));
  // Orders and customers depend on each other through code and the table.
  assert.ok(b.crossDependencies.some((c) => c.from === "orders" && c.to === "customers"));
  assert.match(renderRequirements(m, "orders"), /expose `GET \/api\/orders\/\{id\}` \(handler `get_order`\)/);
});

test("rust: axum, rocket, actix config, nest and mount prefixes", async () => {
  const m = await scanCodebase(frameworks);
  assert.deepEqual(eps(m), [
    "ANY /ping",
    "GET /admin/stats",
    "GET /api/pets/<id>",
    "GET /items",
    "GET /items/:id",
    "GET /v2/legacy",
    "HEAD /v2/legacy",
    "POST /api/pets",
    "POST /items",
  ]);
  const stats = m.endpoints.find((e) => e.handler === "stats")!;
  assert.equal(m.types.find((t) => t.id === stats.owner)!.ref.file, "src/items.rs"); // handler lives in items.rs
});

test("rust: rabbitmq, nats and sqs destinations, and the sea-orm table", async () => {
  const m = await scanCodebase(frameworks);
  assert.deepEqual(m.messaging.map((x) => `${x.role} ${x.technology} ${x.destination}`).sort(), [
    "consumer nats inventory.updated",
    "consumer rabbitmq payments.settled",
    "consumer sqs https://sqs.example/jobs-in",
    "producer nats inventory.requested",
    "producer rabbitmq payments.requested",
    "producer sqs https://sqs.example/jobs-out",
  ]);
  assert.ok(data(m).includes("jpa-entity cakes unknown src/sea.rs"));
});

test("rust: prose that mentions SQL words, test functions and the tests folder are ignored", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rustneg-"));
  await fs.mkdir(path.join(dir, "src"), { recursive: true });
  await fs.mkdir(path.join(dir, "tests"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "src", "lib.rs"),
    `pub fn help() -> &'static str { "Select an item from the list, then update the cart" }

#[test]
fn in_a_test() { let _ = "SELECT id FROM secret WHERE 1"; }

pub fn real() { let _ = "SELECT id FROM accounts WHERE id = 1"; }
`,
  );
  await fs.writeFile(path.join(dir, "tests", "api.rs"), `fn t() { let _ = "DELETE FROM everything"; }`);
  const m = await scanCodebase(dir);
  assert.deepEqual(data(m), ["sql accounts read src/lib.rs"]);
  assert.equal(m.languages.rust, 1);
  const withTests = await scanCodebase(dir, { includeTests: true });
  assert.ok(data(withTests).some((x) => x.includes("everything")));
});
