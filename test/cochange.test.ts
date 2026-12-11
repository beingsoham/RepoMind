// Co-change: pair counting, coupling metrics, bulk-commit and noise filtering, hidden coupling.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { coChange, coChangeFor, MAX_FILES_PER_COMMIT } = await import("../server/tools/cochange.ts");

let dir = "";
let n = 0;
async function commit(changes: Record<string, string>) {
  for (const [p, body] of Object.entries(changes)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `c${++n}`]);
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-cochange-"));
  execFileSync("git", ["-C", dir, "init", "-q"]);
  await commit({ "src/api.ts": "0", "src/client.ts": `import "./api";`, "src/schema.sql": "0", "src/lonely.ts": "0" });
  // api.ts + schema.sql change together 4 times with no import link → hidden coupling
  for (let i = 1; i <= 4; i++) await commit({ "src/api.ts": `${i}`, "src/schema.sql": `${i}`, "package-lock.json": `${i}` });
  // client.ts + api.ts change together 2 more times (they ARE linked by an import)
  for (let i = 5; i <= 6; i++) await commit({ "src/api.ts": `${i}`, "src/client.ts": `import "./api"; // ${i}` });
  // a bulk commit touching many files must not create coupling
  const bulk: Record<string, string> = { "src/lonely.ts": "bulk" };
  for (let i = 0; i < MAX_FILES_PER_COMMIT + 5; i++) bulk[`gen/f${i}.ts`] = "x";
  bulk["src/schema.sql"] = "bulk";
  await commit(bulk);
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("finds the strongest pair and marks hidden coupling", async () => {
  const r = await coChange("all");
  const top = r.pairs[0];
  assert.deepEqual([top.a, top.b], ["src/api.ts", "src/schema.sql"]);
  assert.equal(top.shared, 5); // 4 together + the first commit
  assert.equal(top.linked, false);
  assert.equal(top.confBA, 100); // every schema.sql commit (outside bulk) also changed api.ts
});

test("pairs with an import edge are marked linked", async () => {
  const r = await coChange("all");
  const p = r.pairs.find((x) => x.a === "src/api.ts" && x.b === "src/client.ts");
  assert.ok(p, "api/client pair present");
  assert.equal(p.linked, true);
  assert.equal(p.shared, 3);
});

test("bulk commits and lockfiles are ignored", async () => {
  const r = await coChange("all");
  assert.equal(r.bulkSkipped, 1);
  assert.ok(!r.pairs.some((p) => p.a.startsWith("gen/") || p.b.startsWith("gen/")));
  assert.ok(!r.pairs.some((p) => p.a.endsWith("package-lock.json") || p.b.endsWith("package-lock.json")));
  assert.ok(!r.pairs.some((p) => p.a === "src/lonely.ts" || p.b === "src/lonely.ts"));
});

test("per-file partners are ranked by confidence", async () => {
  const r = await coChangeFor("src/schema.sql", "all");
  assert.equal(r.partners[0].id, "src/api.ts");
  assert.equal(r.partners[0].confidence, 100);
  assert.equal((await coChangeFor("src/lonely.ts", "all")).partners.length, 0);
});
