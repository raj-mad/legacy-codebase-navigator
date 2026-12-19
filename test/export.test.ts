import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCodebase } from "../src/scan/scan.js";
import { exportPack, toCsv } from "../src/export/pack.js";
import { buildStories, renderStories } from "../src/generate/stories.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const shop = path.join(here, "..", "examples", "legacy-shop");

/** A throwaway copy of the example so exports never touch the repo. */
async function copyShop(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "navigator-export-"));
  await fs.cp(path.join(shop, "src"), path.join(dir, "src"), { recursive: true });
  return dir;
}

/** Minimal RFC 4180 reader, so the test does not trust the writer's own quoting. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

test("renderStories still renders from the structured drafts", async () => {
  const model = await scanCodebase(shop);
  const epics = buildStories(model);
  assert.ok(epics.length >= 6);
  const text = renderStories(model, "customer");
  assert.match(text, /## Epic: Re-platform customer as a Spring Boot microservice/);
  assert.match(text, /### S1\. Bootstrap the customer service/);
});

test("the pack contains every document", async () => {
  const dir = await copyShop();
  const result = await exportPack(await scanCodebase(dir));
  assert.equal(result.outputDir, path.join(dir, "docs", "modernization"));
  for (const f of [
    "README.md", "ARCHITECTURE.md", "BOUNDARIES.md", "REQUIREMENTS.md", "STORIES.md",
    "jira-stories.csv", "requirements/billing.md", "requirements/order.md", "stories/billing.md",
  ]) {
    assert.ok(result.files.includes(`docs/modernization/${f}`), f);
    await fs.access(path.join(dir, "docs", "modernization", f));
  }
  const arch = await fs.readFile(path.join(result.outputDir, "ARCHITECTURE.md"), "utf8");
  assert.equal((arch.match(/```mermaid/g) ?? []).length, 2);
  const reqs = await fs.readFile(path.join(result.outputDir, "REQUIREMENTS.md"), "utf8");
  assert.match(reqs, /REQ-BILLIN-001/);
  assert.match(reqs, /Source: src\/main\/java\/com\/acme\/retail\//);
});

test("the Jira CSV has one epic per module and stories linked to them", async () => {
  const dir = await copyShop();
  const result = await exportPack(await scanCodebase(dir));
  const rows = parseCsv(await fs.readFile(path.join(result.outputDir, "jira-stories.csv"), "utf8"));
  const [header, ...body] = rows;
  assert.deepEqual(header, ["Issue Type", "Summary", "Description", "Epic Name", "Epic Link", "Labels"]);
  assert.ok(body.every((r) => r.length === header.length));

  const epics = body.filter((r) => r[0] === "Epic");
  const stories = body.filter((r) => r[0] === "Story");
  assert.deepEqual(epics.map((r) => r[3]).sort(), ["billing", "customer", "inventory", "order", "report", "shipping"]);
  assert.ok(stories.length > 20);
  const epicNames = new Set(epics.map((r) => r[3]));
  for (const s of stories) assert.ok(epicNames.has(s[4]), `story ${s[1]} links to epic ${s[4]}`);
  // Descriptions keep their line breaks and citations.
  const preserve = stories.find((r) => r[1] === "Preserve GET /api/invoices/{id}")!;
  assert.match(preserve[2], /\n/);
  assert.match(preserve[2], /InvoiceController\.java:\d+/);
  assert.match(preserve[5], /legacy-migration/);
});

test("toCsv quotes commas, quotes and newlines", () => {
  const csv = toCsv([["a,b", 'say "hi"', "line1\nline2", "plain"]]);
  assert.deepEqual(parseCsv(csv), [["a,b", 'say "hi"', "line1\nline2", "plain"]]);
});

test("output stays inside the scanned folder", async () => {
  const dir = await copyShop();
  const model = await scanCodebase(dir);
  await assert.rejects(exportPack(model, { outputDir: "../escape" }), /inside/);
  await assert.rejects(exportPack(model, { outputDir: path.resolve(dir, "..") }), /inside/);
  await assert.rejects(exportPack(model, { outputDir: "docs/../../x" }), /inside/);
});

test("exporting twice gives identical files and touches nothing else", async () => {
  const dir = await copyShop();
  await fs.writeFile(path.join(dir, "keep.txt"), "mine");
  const first = await exportPack(await scanCodebase(dir));
  const snapshot = new Map<string, string>();
  for (const f of first.files) snapshot.set(f, await fs.readFile(path.join(dir, f), "utf8"));
  const second = await exportPack(await scanCodebase(dir));
  assert.deepEqual(second.files, first.files);
  for (const f of second.files) assert.equal(await fs.readFile(path.join(dir, f), "utf8"), snapshot.get(f));
  assert.equal(await fs.readFile(path.join(dir, "keep.txt"), "utf8"), "mine");
});

test("a branch option commits only the pack and never pushes", async () => {
  const dir = await copyShop();
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "legacy code");
  await fs.writeFile(path.join(dir, "uncommitted.txt"), "work in progress");

  process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Test";
  process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "test@example.com";
  const result = await exportPack(await scanCodebase(dir), { branch: "docs/modernization-pack" });
  assert.equal(result.branch, "docs/modernization-pack");
  assert.ok(result.commit);

  assert.equal(git("branch", "--show-current").trim(), "docs/modernization-pack");
  const changed = git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
  assert.ok(changed.length >= 9);
  assert.ok(changed.every((f) => f.startsWith("docs/modernization/")), changed.join(","));
  // Unrelated work is left alone, and main still has only the original commit.
  assert.match(git("status", "--short"), /uncommitted\.txt/);
  assert.equal(git("rev-list", "--count", "main").trim(), "1");
  assert.equal(git("remote").trim(), "");

  await assert.rejects(exportPack(await scanCodebase(dir), { branch: "docs/modernization-pack" }), /already exists/);
  await assert.rejects(exportPack(await scanCodebase(dir), { branch: "bad name;rm" }), /branch name/i);
});

test("a branch on a folder that is not a git repository is refused", async () => {
  const dir = await copyShop();
  await assert.rejects(exportPack(await scanCodebase(dir), { branch: "docs/x" }), /git repository/);
});
