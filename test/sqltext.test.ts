import { test } from "node:test";
import assert from "node:assert/strict";
import { sqlAccesses } from "../src/analyzers/sqltext.js";

const flat = (text: string) => sqlAccesses(text).map((a) => `${a.operation} ${a.target}`).sort();

test("each table gets the operation of the keyword in front of it", () => {
  assert.deepEqual(flat("INSERT INTO archive SELECT id FROM live WHERE old = 1"), ["read live", "write archive"]);
  assert.deepEqual(flat("UPDATE stock s SET on_hand = 0 WHERE sku IN (SELECT sku FROM order_lines)"), [
    "read order_lines",
    "write stock",
  ]);
  assert.deepEqual(flat("DELETE FROM tmp_rows WHERE id IN (SELECT id FROM done)"), ["read done", "write tmp_rows"]);
});

test("names defined by WITH are not tables, and a write inside WITH is a write", () => {
  const sql = `with inserted as (insert into comments (body) values ($1) returning id)
               select c.id from inserted join comments c using (id) where c.id > 0`;
  assert.deepEqual(flat(sql), ["read comments", "write comments"]);
});

test("quoted names count, and FOR UPDATE and sentences do not", () => {
  assert.deepEqual(flat('select id from "user" where id = $1'), ["read user"]);
  assert.deepEqual(flat("select id from jobs where done = 0 for update nowait"), ["read jobs"]);
  assert.deepEqual(flat("Select an item from the list, then update the cart"), []);
});

test("stored procedure calls are recognised", () => {
  assert.deepEqual(sqlAccesses("{call sp_credit_check(?, ?)}"), [
    { kind: "stored-procedure", target: "sp_credit_check", operation: "call" },
  ]);
});
