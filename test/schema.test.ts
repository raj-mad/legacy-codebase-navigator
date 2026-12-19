import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeArchitecture, renderArchitecture } from "../src/generate/architecture.js";
import { boundariesOf } from "../src/generate/modules.js";
import { renderSchema } from "../src/generate/schema.js";
import { renderRequirements } from "../src/generate/requirements.js";
import { renderStories } from "../src/generate/stories.js";
import { exampleDir } from "../scripts/example.js";

const key = (d: { via?: string; target: string; operation: string }) => `${d.operation} ${d.target.toLowerCase()} via ${d.via}`;

test("code that calls a stored procedure is given the tables the procedure touches", async () => {
  const m = await scanCodebase(exampleDir);
  const derived = m.dataAccess.filter((d) => d.via).map(key).sort();
  assert.deepEqual(derived, [
    "read customers via sp_credit_check",
    "read invoices via sp_credit_check",
    "read order_lines via sp_reserve_stock",
    "write customers via sp_credit_check",
    "write stock_items via sp_reserve_stock",
  ]);
  // The derived access points at the Java call site, and belongs to the calling type.
  const inv = m.dataAccess.find((d) => d.via === "sp_credit_check" && d.target === "invoices")!;
  assert.match(inv.ref.file, /customer\/CustomerDao\.java$/);
  assert.ok(inv.owner);
});

test("hidden table use shows up as shared tables, but does not change the module grouping", async () => {
  const m = await scanCodebase(exampleDir);
  const a = analyzeArchitecture(m);
  assert.deepEqual([...a.modules].sort(), ["billing", "customer", "inventory", "order", "report", "shipping"]);

  const invoices = a.tables.find((t) => t.table === "invoices")!;
  assert.equal(invoices.owner, "billing");
  const customer = invoices.consumers.find((c) => c.module === "customer")!;
  assert.match(customer.operations.join(), /read \(via sp_credit_check\)/);
});

test("foreign keys that cross modules are listed and do not glue modules together", async () => {
  const m = await scanCodebase(exampleDir);
  const fks = boundariesOf(m).crossForeignKeys.map((f) => `${f.table}.${f.columns.join()}>${f.refTable}`).sort();
  assert.deepEqual(fks, [
    "invoices.customer_id>customers",
    "invoices.order_id>orders",
    "order_lines.sku>stock_items",
    "orders.customer_id>customers",
    "shipments.order_id>orders",
  ]);
  const report = renderArchitecture(m);
  assert.match(report, /## Foreign keys across services/);
  assert.match(report, /\| `shipments` \| order_id \| `orders` \| shipping \| order \|/);
});

test("map_schema lists tables, routines and who calls them", async () => {
  const text = renderSchema(await scanCodebase(exampleDir));
  assert.match(text, /6 tables, 2 procedures/);
  assert.match(text, /### orders\n- Defined at src\/main\/resources\/db\/schema\.sql:\d+/);
  assert.match(text, /- References `customers` through customer_id \(fk_orders_customer\)/);
  assert.match(text, /- Referenced by: .*order_lines\(order_id\)/);
  assert.match(text, /### sp_credit_check \(procedure\)[\s\S]*- Reads: customers, invoices[\s\S]*- Writes: customers/);
  assert.match(text, /Called from code: src\/main\/java\/com\/acme\/retail\/customer\/CustomerDao\.java:14/);
  assert.match(text, /None\. Every table is reached by code or a routine\./);

  const one = renderSchema(await scanCodebase(exampleDir), "ORDERS");
  assert.match(one, /### orders/);
  assert.doesNotMatch(one, /### customers/);
  assert.match(renderSchema(await scanCodebase(exampleDir), "nope"), /No table named/);
});

test("requirements and stories describe what a procedure does", async () => {
  const m = await scanCodebase(exampleDir);
  const req = renderRequirements(m, "customer");
  assert.match(req, /invoke stored procedure `sp_credit_check` \(defined at src\/main\/resources\/db\/procedures\.sql:\d+\)/);
  assert.match(req, /read from `invoices` through `sp_credit_check`/);
  const stories = renderStories(m, "customer");
  assert.match(stories, /port or replace stored procedure `sp_credit_check`.*reads customers, invoices, writes customers/);
});

test("with no SQL files the schema tool says what to do", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nosql-"));
  await fs.writeFile(path.join(dir, "A.java"), "class A {}");
  const text = renderSchema(await scanCodebase(dir));
  assert.match(text, /No SQL schema or routines were found/);
  assert.match(text, /pg_dump/);
});

test("nested procedure calls, views and tables no code touches", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chain-"));
  const java = path.join(dir, "src/main/java/app");
  await fs.mkdir(java, { recursive: true });
  await fs.mkdir(path.join(dir, "db"), { recursive: true });
  await fs.writeFile(
    path.join(java, "AccountDao.java"),
    `package app;
import org.springframework.stereotype.Repository;
@Repository
public class AccountDao {
  void run() {
    jdbcTemplate.execute("{call sp_outer(?)}");
    jdbcTemplate.query("SELECT * FROM v_active", mapper);
  }
}
`,
  );
  await fs.writeFile(
    path.join(dir, "db/all.sql"),
    `CREATE TABLE base_a (id NUMBER);
CREATE TABLE base_b (id NUMBER);
CREATE TABLE forgotten (id NUMBER);
CREATE VIEW v_active AS SELECT a.id FROM base_a a, base_b b WHERE a.id = b.id;
CREATE OR REPLACE PROCEDURE sp_inner IS
BEGIN
  UPDATE base_b SET id = id + 1;
  EXECUTE IMMEDIATE 'DELETE FROM somewhere';
END;
/
CREATE OR REPLACE PROCEDURE sp_outer (p NUMBER) IS
BEGIN
  sp_inner;
  sp_unknown(p);
END;
/
`,
  );
  const m = await scanCodebase(dir);
  const derived = m.dataAccess.filter((d) => d.via).map(key).sort();
  assert.deepEqual(derived, [
    "read base_a via v_active",
    "read base_b via v_active",
    "write base_b via sp_outer",
  ]);
  const outer = m.routines!.find((r) => r.name === "sp_outer")!;
  assert.deepEqual(outer.calls, ["sp_inner"]); // sp_unknown does not exist, so it is not a call we can follow
  const text = renderSchema(m);
  assert.match(text, /`forgotten`/); // never touched
  assert.match(text, /sp_inner \(procedure\)[\s\S]*Builds SQL at run time/);
});

test("a model saved by an older version is scanned again, so new data such as SQL is not missed", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stale-"));
  await fs.writeFile(path.join(dir, "A.java"), "class A {}");
  await scanCodebase(dir);
  await fs.writeFile(path.join(dir, "schema.sql"), "CREATE TABLE t (id INT);");
  // Pretend the saved model came from a version that did not read SQL.
  const file = path.join(dir, ".navigator", "model.json");
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  delete saved.modelVersion;
  delete saved.schemaTables;
  await fs.writeFile(file, JSON.stringify(saved));
  const { getModel } = await import("../src/store.js");
  const m = await getModel(dir);
  assert.equal(m.schemaTables?.length, 1);
});
