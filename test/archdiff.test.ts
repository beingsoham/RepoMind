// Architecture Diff: compares snapshots of two commits (and the working tree) without touching the repo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo, getRepo } = await import("../server/repo.ts");
const { archDiff, refs, cleanupSnapshots, WORKTREE } = await import("../server/tools/archdiff.ts");

let dir = "";
const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]).toString().trim();
async function write(files: Record<string, string>) {
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-archdiff-"));
  git("init", "-q");
  // v1: a -> b, uses lodash, one cycle c <-> d
  await write({
    "package.json": JSON.stringify({ dependencies: { express: "4" } }),
    "src/a.ts": `import { b } from "./b";\nimport _ from "lodash";`,
    "src/b.ts": `export const b = 1;`,
    "src/c.ts": `import "./d";`,
    "src/d.ts": `import "./c";`,
  });
  git("add", "-A"); git("commit", "-qm", "v1"); git("tag", "v1");
  // v2: cycle resolved, new file e with zod + env var, lodash dropped
  await write({
    "package.json": JSON.stringify({ dependencies: { express: "4", react: "19" } }),
    "src/a.ts": `import { b } from "./b";\nimport { e } from "./e";`,
    "src/d.ts": `export const d = 1;`,
    "src/e.ts": `import { z } from "zod";\nexport const e = process.env.API_KEY;`,
    "src/server.ts": `app.get("/health", ok);\napp.post("/orders", createOrder);`,
  });
  git("add", "-A"); git("commit", "-qm", "v2");
  await openRepo(dir);
});
after(async () => { await cleanupSnapshots(); await fs.rm(dir, { recursive: true, force: true }); });

test("diffs two commits: files, imports, cycles, packages, stack, env", async () => {
  const d = await archDiff("v1", "HEAD");
  assert.deepEqual(d.files.added, ["src/e.ts", "src/server.ts"]);
  assert.ok(d.edges.added.some((e) => e.from === "src/a.ts" && e.to === "src/e.ts"));
  assert.ok(d.edges.removed.some((e) => e.from === "src/d.ts" && e.to === "src/c.ts"));
  assert.deepEqual(d.cycles.resolved, [["src/c.ts", "src/d.ts"]]);
  assert.deepEqual(d.cycles.added, []);
  assert.deepEqual(d.packages.added.map((p) => p.name), ["zod"]);
  assert.deepEqual(d.packages.removed, ["lodash"]);
  assert.ok(d.stack.added.includes("React"));
  assert.deepEqual(d.env.added, ["API_KEY"]);
  assert.deepEqual(d.routes.added, ["GET /health", "POST /orders"]);
  assert.equal(d.summary.routesAdded, 2);
  assert.match(d.base, /^v1 · [0-9a-f]{7} · v1$/);
});

test("compares a commit with the working tree", async () => {
  await write({ "src/f.ts": `import { b } from "./b";` });
  await openRepo(dir); // rescan to pick up the new file
  const d = await archDiff("HEAD", WORKTREE);
  assert.deepEqual(d.files.added, ["src/f.ts"]);
  assert.equal(d.summary.edgesAdded, 1);
});

test("never touches the repo: no checkout, no new worktrees, open repo unchanged", async () => {
  const head = git("rev-parse", "HEAD");
  await archDiff("v1", "HEAD");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("worktree", "list").split("\n").length, 1);
  assert.equal(getRepo().root, path.resolve(dir), "the open repo is still the real one, not a snapshot");
  assert.equal(getRepo().isGit, true);
  assert.match(git("status", "--porcelain"), /^\?\? src\/f\.ts$/); // only the file this test added
});

test("rejects bad refs and option injection", async () => {
  await assert.rejects(archDiff("--output=/tmp/x", "HEAD"), /Not a valid git ref/);
  await assert.rejects(archDiff("does-not-exist", "HEAD"), /Unknown commit/);
  await assert.rejects(archDiff("HEAD", "HEAD"), /two different/);
});

test("lists refs to pick from", async () => {
  const r = await refs();
  assert.ok(r.tags.includes("v1"));
  assert.equal(r.commits.length, 2);
});
