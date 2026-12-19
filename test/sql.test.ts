import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import type { CodebaseModel, Routine, SchemaTable } from "../src/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dialect = (name: string) => scanCodebase(path.join(here, "fixtures", "sql", name));

const table = (m: CodebaseModel, name: string): SchemaTable => {
  const t = m.schemaTables?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  assert.ok(t, `table ${name} not found in ${m.schemaTables?.map((x) => x.name).join(", ")}`);
  return t;
};
const routine = (m: CodebaseModel, name: string): Routine => {
  const r = m.routines?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  assert.ok(r, `routine ${name} not found in ${m.routines?.map((x) => x.name).join(", ")}`);
  return r;
};
const sorted = (a: string[]) => a.map((s) => s.toLowerCase()).sort();

test("oracle: tables, keys, alter table, index and view", async () => {
  const m = await dialect("oracle");
  assert.equal(m.languages.sql, 2);
  assert.deepEqual(sorted(m.schemaTables!.map((t) => t.name)), ["customers", "order_lines", "orders"]);

  const customers = table(m, "customers");
  assert.deepEqual(customers.primaryKey, ["id"]);
  const bal = customers.columns.find((c) => c.name === "balance")!;
  assert.equal(bal.type, "NUMBER(12,2)");
  assert.equal(customers.columns.find((c) => c.name === "created_at")!.type, "TIMESTAMP WITH TIME ZONE");
  assert.equal(customers.columns.find((c) => c.name === "name")!.nullable, false);
  assert.equal(customers.indexes[0].unique, true);
  assert.deepEqual(customers.indexes[0].columns, ["name"]);

  const orders = table(m, "orders");
  assert.deepEqual(orders.primaryKey, ["id"]); // inline primary key
  assert.equal(orders.foreignKeys.length, 1);
  assert.equal(orders.foreignKeys[0].refTable, "customers");
  assert.deepEqual(orders.foreignKeys[0].columns, ["customer_id"]);

  const lines = table(m, "order_lines");
  assert.deepEqual(lines.primaryKey, ["id"]); // added by ALTER TABLE
  assert.equal(lines.foreignKeys[0].refTable, "orders");

  const view = routine(m, "v_open_orders");
  assert.equal(view.kind, "view");
  assert.deepEqual(sorted(view.reads), ["customers", "orders"]);
});

test("oracle: procedures end at the slash, bodies are read, nested IF and LOOP do not end them early", async () => {
  const m = await dialect("oracle");
  const credit = routine(m, "sp_credit_check");
  assert.equal(credit.kind, "procedure");
  assert.deepEqual(sorted(credit.reads), ["customers"]);
  assert.deepEqual(sorted(credit.writes), ["audit_log", "customers"]);

  const close = routine(m, "sp_close_orders");
  assert.deepEqual(sorted(close.reads), ["orders"]);
  assert.deepEqual(sorted(close.writes), ["order_lines"]);
  assert.deepEqual(sorted(close.calls), ["sp_credit_check"]); // a plain call to a known routine
  assert.equal(close.dynamicSql, true);

  const fn = routine(m, "fn_total");
  assert.equal(fn.kind, "function");
  assert.deepEqual(sorted(fn.reads), ["order_lines"]);

  const trg = routine(m, "trg_orders_audit");
  assert.equal(trg.kind, "trigger");
  assert.equal(trg.table, "orders");
  assert.deepEqual(sorted(trg.writes), ["audit_log"]);
});

test("oracle: a package body is one routine, the specification is ignored", async () => {
  const m = await dialect("oracle");
  const pkgs = m.routines!.filter((r) => r.kind === "package");
  assert.equal(pkgs.length, 1);
  assert.equal(pkgs[0].name, "pkg_billing");
  assert.deepEqual(sorted(pkgs[0].writes), ["invoices", "orders"]);
});

test("db2: terminator directive, schema qualified names, inline and table level keys", async () => {
  const m = await dialect("db2");
  assert.deepEqual(sorted(m.schemaTables!.map((t) => t.name)), ["claim", "policy"]);
  const claim = table(m, "CLAIM");
  assert.equal(claim.schema, "ACME");
  assert.deepEqual(claim.primaryKey, ["CLAIM_ID"]);
  assert.equal(claim.foreignKeys[0].refTable, "POLICY");
  assert.equal(claim.columns.find((c) => c.name === "AMOUNT")!.type, "DECIMAL(11,2)");

  const settle = routine(m, "SETTLE_CLAIM");
  assert.deepEqual(sorted(settle.reads), ["claim"]);
  assert.deepEqual(sorted(settle.writes), ["policy"]);
  assert.deepEqual(sorted(settle.calls), ["acme.notify_holder"]);
  const notify = routine(m, "NOTIFY_HOLDER");
  assert.deepEqual(sorted(notify.writes), ["notice"]);
});

test("postgresql: dollar quoted bodies, references, PERFORM, trigger function and view", async () => {
  const m = await dialect("postgres");
  assert.deepEqual(sorted(m.schemaTables!.map((t) => t.name)), ["accounts", "transfers"]);
  const transfers = table(m, "transfers");
  assert.deepEqual(transfers.foreignKeys.map((f) => f.refTable).sort(), ["accounts", "accounts"]);
  assert.deepEqual(transfers.foreignKeys.map((f) => f.columns[0]).sort(), ["from_id", "to_id"]);
  assert.equal(transfers.indexes[0].name, "idx_transfers_from");

  const apply = routine(m, "apply_transfer");
  assert.deepEqual(sorted(apply.reads), ["transfers"]);
  assert.deepEqual(sorted(apply.writes), ["accounts"]);
  assert.deepEqual(sorted(apply.calls), ["write_audit"]);

  const audit = routine(m, "write_audit"); // statement ends at the semicolon after the body
  assert.deepEqual(sorted(audit.writes), ["audit_trail"]);

  const trg = routine(m, "trg_touch");
  assert.equal(trg.kind, "trigger");
  assert.equal(trg.table, "accounts");
  assert.deepEqual(sorted(trg.calls), ["touch_account"]);

  assert.deepEqual(sorted(routine(m, "account_totals").reads), ["accounts"]);
});

test("mysql: backtick names, DELIMITER blocks, inline keys and triggers", async () => {
  const m = await dialect("mysql");
  const pets = table(m, "pets");
  assert.deepEqual(pets.primaryKey, ["id"]);
  assert.equal(pets.foreignKeys[0].refTable, "owners");
  assert.equal(pets.indexes.find((i) => i.name === "ux_owner")!.unique, true);
  assert.equal(table(m, "owners").columns.find((c) => c.name === "last_name")!.type, "varchar(30)");

  const rename = routine(m, "rename_owner");
  assert.deepEqual(sorted(rename.reads), ["pets"]);
  assert.deepEqual(sorted(rename.writes), ["owner_history", "owners"]);

  const trg = routine(m, "trg_owner_delete");
  assert.equal(trg.table, "owners");
  assert.deepEqual(sorted(trg.writes), ["pets"]);
});

test("a table defined twice, as in per dialect copies, is merged once", async () => {
  const m = await scanCodebase(path.join(here, "fixtures", "sql"));
  const owners = m.schemaTables!.filter((t) => t.name.toLowerCase() === "owners");
  assert.equal(owners.length, 1);
  assert.ok(m.languages.sql >= 5);
});

test("expression indexes are skipped, dialect copies of an index merge, and join tables count as data", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sqlx-"));
  await fs.mkdir(path.join(dir, "db/a"), { recursive: true });
  await fs.mkdir(path.join(dir, "db/b"), { recursive: true });
  await fs.mkdir(path.join(dir, "src/main/java/app"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "db/a/schema.sql"),
    `CREATE TABLE pets (id INT PRIMARY KEY, owner_id INT, name VARCHAR(30));
CREATE UNIQUE INDEX ux_expr ON pets (owner_id, LOWER(name));
CREATE INDEX pets_owner ON pets (owner_id);`,
  );
  await fs.writeFile(
    path.join(dir, "db/b/schema.sql"),
    `CREATE TABLE pets (id INT, owner_id INT, KEY idx_owner (owner_id));`,
  );
  await fs.writeFile(
    path.join(dir, "src/main/java/app/Vet.java"),
    `package app;
import jakarta.persistence.*;
@Entity
@Table(name = "vets")
public class Vet {
  @ManyToMany
  @JoinTable(name = "vet_specialties", joinColumns = @JoinColumn(name = "vet_id"))
  private java.util.Set<String> specialties;
}
`,
  );
  const m = await scanCodebase(dir);
  const pets = table(m, "pets");
  assert.equal(pets.indexes.length, 1);
  assert.equal(pets.indexes[0].unique, false);
  assert.equal(pets.indexes[0].name, "pets_owner");
  assert.ok(m.dataAccess.some((d) => d.kind === "jpa-entity" && d.target === "vet_specialties"));
});
