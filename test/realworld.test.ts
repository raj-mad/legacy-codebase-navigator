import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { analyzeBoundaries } from "../src/generate/graph.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/java-realworld",
);

test("test sources are skipped by default", async () => {
  const m = await scanCodebase(fixture);
  assert.ok(!m.types.some((t) => t.name === "PetTypeRepositoryTests"));
  assert.ok(!m.dataAccess.some((d) => d.target === "test_only_table"));
  assert.equal(m.languages.java, 8);
});

test("test sources can be included on request", async () => {
  const m = await scanCodebase(fixture, { includeTests: true });
  assert.ok(m.types.some((t) => t.name === "PetTypeRepositoryTests"));
  assert.ok(m.dataAccess.some((d) => d.target === "test_only_table"));
});

test("qualified type names are one reference, not one per package segment", async () => {
  const m = await scanCodebase(fixture);
  const names = new Set(m.dependencies.map((d) => d.to));
  for (const bogus of ["org", "example", "app", "model"]) assert.ok(!names.has(bogus), bogus);
  assert.ok(m.dependencies.some((d) => d.to === "BaseEntity" && d.kind === "extends"));
});

test("a JPQL entity name resolves to the entity table", async () => {
  const m = await scanCodebase(fixture);
  const sql = m.dataAccess.filter((d) => d.kind === "sql").map((d) => d.target).sort();
  assert.deepEqual(sql, ["types", "visits"]);
});

test("module names ignore the shared package prefix", async () => {
  const m = await scanCodebase(fixture);
  const names = analyzeBoundaries(m).modules.map((x) => x.name).sort();
  assert.deepEqual(names, ["owner", "vet"]);
  const vet = analyzeBoundaries(m).moduleOfType;
  const typeId = (n: string) => m.types.find((t) => t.name === n)!.id;
  assert.notEqual(vet.get(typeId("VetController")), vet.get(typeId("PetType")));
});

test("a shared base class does not merge unrelated modules", async () => {
  const m = await scanCodebase(fixture);
  const result = analyzeBoundaries(m);
  const where = (n: string) => result.moduleOfType.get(m.types.find((t) => t.name === n)!.id);
  assert.notEqual(where("Vet"), where("PetType"));
  assert.equal(where("Vet"), where("VetController"));
  assert.equal(where("Visit"), where("PetType"));
  assert.deepEqual(result.modules.map((x) => x.name).sort(), ["owner", "vet"]);
  const hub = result.sharedTypes.find((t) => t.name === "BaseEntity");
  assert.ok(hub);
  assert.equal(hub.dependents, 3);
});
