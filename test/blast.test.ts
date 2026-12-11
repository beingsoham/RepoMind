// Blast Radius: dependents, test coverage detection, risk and uncommitted-changes mode.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { blastRadius, changedFiles, isTestFile } = await import("../server/tools/blast.ts");

let dir = "";
const files: Record<string, string> = {
  "package.json": JSON.stringify({ devDependencies: { vitest: "^3" } }),
  "src/core.ts": "export const core = 1;",
  "src/leaf.ts": "export const leaf = 1;",
  ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`src/user${i}.ts`, `import { core } from "./core";`])),
  "src/core.test.ts": `import { core } from "./core";`,
  "src/mid.ts": `import { leaf } from "./leaf";`,
  "src/top.ts": `import "./mid";`,
  "go.mod": "module example.com/app\n\ngo 1.22\n",
  "pkg/calc/calc.go": "package calc",
  "pkg/calc/calc_test.go": "package calc",
};
const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-blast-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("recognises test files across languages", () => {
  for (const t of ["a/foo.test.ts", "a/foo.spec.jsx", "tests/x.py", "pkg/test_x.py", "pkg/x_test.go", "__tests__/a.js"]) assert.ok(isTestFile(t), t);
  for (const t of ["src/testing.ts", "src/contest.py", "latest.go"]) assert.ok(!isTestFile(t), t);
});

test("many dependents with tests → high risk, tests and runner found", async () => {
  const r = await blastRadius(["src/core.ts"]);
  assert.equal(r.affected.length, 12); // 11 users + the test
  assert.equal(r.risk, "high");
  assert.deepEqual(r.tests.map((t) => t.id), ["src/core.test.ts"]);
  assert.match(r.testCommand ?? "", /^npx vitest run src\/core\.test\.ts$/);
});

test("transitive dependents and untested change → raised risk", async () => {
  const r = await blastRadius(["src/leaf.ts"]);
  assert.deepEqual(r.affected.map((a) => [a.id, a.depth]), [["src/mid.ts", 1], ["src/top.ts", 2]]);
  assert.equal(r.tests.length, 0);
  assert.equal(r.risk, "medium");
  assert.ok(r.reasons.includes("no tests cover it"));
});

test("Go: package tests cover files by convention", async () => {
  const r = await blastRadius(["pkg/calc/calc.go"]);
  assert.deepEqual(r.tests.map((t) => t.id), ["pkg/calc/calc_test.go"]);
  assert.equal(r.testCommand, "go test ./pkg/calc");
});

test("co-change partners outside the import graph are listed", async () => {
  // core.ts and leaf.ts were committed together once (the initial commit): below the 50% / minShared bar
  const before = await blastRadius(["src/leaf.ts"]);
  assert.deepEqual(before.coChanged, []);
  // Now change leaf.ts together with core.ts twice more: they become coupled without importing each other
  for (const v of [3, 4]) {
    await fs.writeFile(path.join(dir, "src/leaf.ts"), `export const leaf = ${v};`);
    await fs.writeFile(path.join(dir, "src/core.ts"), `export const core = ${v};`);
    git("commit", "-qam", `pair ${v}`);
  }
  await openRepo(dir); // reopen so history is re-read
  const r = await blastRadius(["src/leaf.ts"]);
  assert.equal(r.coChanged[0]?.id, "src/core.ts");
  assert.ok(r.reasons.some((x) => /usually changes? with it/.test(x)));
});

test("uncommitted changes mode lists modified files", async () => {
  await fs.writeFile(path.join(dir, "src/leaf.ts"), "export const leaf = 2;");
  assert.deepEqual(await changedFiles(), ["src/leaf.ts"]);
  git("checkout", "-q", "--", "src/leaf.ts");
  assert.deepEqual(await changedFiles(), []);
});
