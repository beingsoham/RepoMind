// Hotspots from git history: frequency × size, time windows, noise filtering, deleted files.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { hotspots } = await import("../server/tools/hotspots.ts");

let dir = "";
const DAY = 24 * 3600;
const now = Math.floor(Date.now() / 1000);

function commit(file: string, body: string, author: string, daysAgo: number) {
  const date = `@${now - daysAgo * DAY} +0000`;
  execFileSync("bash", ["-c", `mkdir -p "$(dirname "$1")" && printf '%s' "$2" > "$1"`, "_", path.join(dir, file), body]);
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  execFileSync("git", ["-C", dir, "add", "-A"], { env });
  execFileSync("git", ["-C", dir, "-c", `user.name=${author}`, "-c", "user.email=a@b", "commit", "-qm", `edit ${file}`], { env });
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-hot-"));
  execFileSync("git", ["-C", dir, "init", "-q"]);
  const big = "x\n".repeat(400);
  // big.ts: 6 changes by 2 authors, all recent → top hotspot
  for (let i = 0; i < 6; i++) commit("src/big.ts", big + i, i % 2 ? "Ana" : "Bo", 10 + i);
  // small.ts: 6 changes but tiny → lower score than big.ts
  for (let i = 0; i < 6; i++) commit("src/small.ts", `v${i}`, "Ana", 20 + i);
  // old.ts: changed only 400 days ago → excluded from the 90d and 1y windows
  commit("src/old.ts", "old", "Cy", 400);
  // lockfile churns a lot but is noise
  for (let i = 0; i < 8; i++) commit("package-lock.json", `{"v":${i}}`, "Bo", 30 + i);
  // gone.ts existed, then was deleted → must not appear
  commit("src/gone.ts", "bye", "Bo", 5);
  execFileSync("git", ["-C", dir, "rm", "-q", "src/gone.ts"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=Bo", "-c", "user.email=a@b", "commit", "-qm", "rm"]);
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("ranks by change frequency × size", async () => {
  const r = await hotspots("all");
  const order = r.files.map((f) => f.path);
  assert.equal(order[0], "src/big.ts");
  assert.ok(order.indexOf("src/big.ts") < order.indexOf("src/small.ts"));
  const big = r.files[0];
  assert.equal(big.commits, 6);
  assert.equal(big.authors, 2);
  assert.equal(big.kind, "code");
  assert.ok(big.lines >= 400);
});

test("lockfiles are marked as non-code and rank below real code", async () => {
  const r = await hotspots("all");
  const lock = r.files.find((f) => f.path === "package-lock.json")!;
  assert.equal(lock.kind, "other");
  assert.ok(lock.score < r.files.find((f) => f.path === "src/big.ts")!.score);
});

test("deleted files are excluded", async () => {
  const r = await hotspots("all");
  assert.ok(!r.files.some((f) => f.path === "src/gone.ts"));
});

test("time windows filter old history", async () => {
  const all = await hotspots("all");
  const year = await hotspots("1y");
  assert.ok(all.files.some((f) => f.path === "src/old.ts"));
  assert.ok(!year.files.some((f) => f.path === "src/old.ts"));
  assert.equal(all.commits, 23);
  assert.equal(year.commits, 22);
  assert.equal(all.authors, 3);
  assert.equal(year.weekly.length, 52);
  assert.equal(year.weekly.reduce((s, w) => s + w.commits, 0), 22);
});
