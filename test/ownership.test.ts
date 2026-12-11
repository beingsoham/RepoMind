// Ownership: recency-weighted knowledge, bus factor, risks, bots, binaries and blame.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { ownership, blameFile, busFactor } = await import("../server/tools/ownership.ts");

let dir = "";
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);

async function commit(author: string, daysAgo: number, changes: Record<string, string>) {
  for (const [p, body] of Object.entries(changes)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  const date = `@${now - daysAgo * DAY} +0000`;
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  execFileSync("git", ["-C", dir, "add", "-A"], { env });
  execFileSync("git", ["-C", dir, "-c", `user.name=${author}`, "-c", "user.email=x@y", "commit", "-qm", "c"], { env });
}
const lines = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag} ${i}`).join("\n") + "\n";

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-own-"));
  execFileSync("git", ["-C", dir, "init", "-q"]);
  // billing/: Ana alone, recently → single-owner risk
  await commit("Ana", 10, { "billing/a.ts": lines(100, "a"), "billing/b.ts": lines(100, "b"), "billing/c.ts": lines(100, "c") });
  // legacy/: Old wrote it 2 years ago and left → inactive-owner risk
  await commit("Old", 730, { "legacy/x.ts": lines(200, "x"), "legacy/y.ts": lines(200, "y"), "legacy/z.ts": lines(200, "z") });
  // shared/: Ana, Bo and Cy all contribute → no single-owner risk
  await commit("Ana", 20, { "shared/s.ts": lines(50, "ana") });
  await commit("Bo", 20, { "shared/s.ts": lines(50, "ana") + lines(60, "bo") });
  await commit("Cy", 15, { "shared/t.ts": lines(80, "cy") });
  // a bot and a binary file must be ignored
  await commit("dependabot[bot]", 5, { "billing/a.ts": lines(100, "a") + "bump\n" });
  await commit("Bo", 5, { "logo.png": "\x89PNG\x00binary" });
  // i18n/: one translator per language folder → grouped into one parent risk
  for (const [lang, who] of [["de", "Dee"], ["fr", "Fay"], ["es", "Eli"]]) {
    await commit(who, 3, Object.fromEntries(["a", "b", "c"].map((n) => [`i18n/${lang}/${n}.ftl`, lines(30, `${lang}${n}`)])));
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("bus factor is the smallest group holding half the knowledge", () => {
  assert.equal(busFactor([90, 5, 5]), 1);
  assert.equal(busFactor([30, 30, 30, 10]), 2);
  assert.equal(busFactor([]), 0);
});

test("single-owner and inactive-owner areas are flagged", async () => {
  const r = await ownership();
  const billing = r.risks.find((x) => x.dir === "billing");
  assert.equal(billing?.kind, "single-owner");
  assert.equal(billing?.owner, "Ana");
  const legacy = r.risks.find((x) => x.dir === "legacy");
  assert.equal(legacy?.kind, "inactive-owner");
  assert.equal(legacy?.owner, "Old");
});

test("recent work outweighs old work of the same size", async () => {
  const r = await ownership();
  const ana = r.authors.find((a) => a.name === "Ana")!;
  const old = r.authors.find((a) => a.name === "Old")!;
  // Old changed twice as many lines, but two years ago (two half-lives) → less knowledge now.
  assert.ok(ana.share > old.share, `${ana.share} > ${old.share}`);
  assert.equal(old.inactive, true);
  assert.equal(ana.inactive, false);
});

test("bots and binary files are ignored", async () => {
  const r = await ownership();
  assert.ok(!r.authors.some((a) => a.name.includes("[bot]")));
  assert.equal(r.botsIgnored, 1);
  assert.ok(!r.files.some((f) => f.path === "logo.png"));
});

test("blame gives exact current line ownership", async () => {
  const b = await blameFile("shared/s.ts");
  assert.equal(b.totalLines, 110);
  assert.deepEqual(b.authors.map((a) => [a.name, a.lines]), [["Bo", 60], ["Ana", 50]]);
  await assert.rejects(blameFile("../../etc/passwd"));
});

test("sibling sub-folder risks are grouped under their parent", async () => {
  const r = await ownership();
  const i18n = r.risks.filter((x) => x.dir.startsWith("i18n"));
  assert.equal(i18n.length, 1);
  assert.equal(i18n[0].kind, "many-single-owners");
  assert.equal(i18n[0].files, 9);
  assert.match(i18n[0].detail, /3 sub-folders each rely on one person \(3 different people\)/);
});
