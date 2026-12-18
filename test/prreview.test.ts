// PR Review Pack: diff parsing, signals, secrets (never returned), dependencies, reviewers, Markdown safety, CLI and Action file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parse as parseYaml } from "yaml";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { reviewPack, parseNameStatus, parseNumstat, parseAddedLines, MARKER } = await import("../server/tools/prreview.ts");

const dirs: string[] = [];
after(async () => { for (const d of dirs) await fs.rm(d, { recursive: true, force: true }); });

// Built from pieces so this test file itself holds no key-shaped string.
const FAKE_KEY = "AK" + "IA" + "QWERTYUIOP123456";

function sh(dir: string, who: string, daysAgo: number, ...a: string[]) {
  const date = new Date(Date.now() - daysAgo * 86400_000).toISOString();
  const env = { ...process.env, GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who}@x.dev`, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who}@x.dev`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  return execFileSync("git", ["-C", dir, ...a], { env, stdio: "pipe" }).toString();
}
async function put(dir: string, files: Record<string, string | null>) {
  for (const [p, body] of Object.entries(files)) {
    if (body === null) { await fs.rm(path.join(dir, p)); continue; }
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
}

const BASE_FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "demo", version: "1.0.0", scripts: { test: "node --test" }, dependencies: { express: "^5.0.0" } }, null, 2),
  "package-lock.json": "{}",
  "src/auth/session.js": `export function start(user) {\n  return { user, at: 1 };\n}\n`,
  "src/util.js": `export function add(a, b) {\n  return a + b;\n}\n`,
  "src/util.test.js": `import { add } from "./util.js";\nadd(1, 2);\n`,
  "src/index.js": `import { add } from "./util.js";\nimport { start } from "./auth/session.js";\nadd(1, 2); start({});\n`,
  "README.md": "# demo\n",
  ".github/CODEOWNERS": "/src/auth/ @alice\n",
};

/** A repo with `main` and a `feature` branch, left on `feature`. */
async function makeRepo(feature: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-pr-"));
  dirs.push(dir);
  sh(dir, "Ada", 0, "init", "-q", "-b", "main");
  await put(dir, BASE_FILES);
  sh(dir, "Ada", 200, "add", "-A"); sh(dir, "Ada", 200, "commit", "-qm", "base");
  await put(dir, { "src/auth/session.js": BASE_FILES["src/auth/session.js"] + "// more\n".repeat(30) });
  sh(dir, "Alice", 10, "commit", "-qam", "alice works on auth");
  sh(dir, "Alice", 9, "checkout", "-q", "-b", "feature");
  // main moves on after the branch point: those changes must not show up as part of the pull request.
  sh(dir, "Ada", 8, "checkout", "-q", "main");
  await put(dir, { "only-on-main.txt": "x\n" });
  sh(dir, "Ada", 8, "add", "-A"); sh(dir, "Ada", 8, "commit", "-qm", "main moves on");
  sh(dir, "Fran", 7, "checkout", "-q", "feature");
  await feature(dir);
  await openRepo(dir, { remember: false });
  return dir;
}

async function hostile(dir: string) {
  await put(dir, {
    "src/auth/session.js": BASE_FILES["src/auth/session.js"] + "// more\n".repeat(30) + `export const KEY = "${FAKE_KEY}";\n`,
    "package.json": JSON.stringify({ name: "demo", version: "1.0.0", scripts: { test: "node --test", postinstall: "node setup.js" }, dependencies: { express: "^5.0.0", lodahs: "^1.0.0", foo: "github:evil/foo" } }, null, 2),
    ".github/workflows/ci.yml": "on: push\n",
    ".env": "TOKEN=abc\n",
    "src/util.test.js": null,
    "src/we`ird|<b>x</b>.js": "export const x = 1;\n",
    "bin/run.sh": "#!/bin/sh\necho hi\n",
  });
  await fs.chmod(path.join(dir, "bin/run.sh"), 0o755);
  sh(dir, "Fran", 2, "add", "-A"); sh(dir, "Fran", 2, "commit", "-qm", "feature work");
}

test("parsers: name-status with renames, numstat with binary and renames, added line numbers", () => {
  assert.deepEqual(parseNameStatus("M\0a.js\0R100\0old.js\0new.js\0D\0gone.js\0A\0n.js\0"), [
    { status: "M", path: "a.js" }, { status: "R", oldPath: "old.js", path: "new.js" }, { status: "D", path: "gone.js" }, { status: "A", path: "n.js" }]);
  const n = parseNumstat("3\t1\ta.js\0-\t-\timg.png\0" + "5\t0\t\0old.js\0new.js\0");
  assert.deepEqual(n.get("a.js"), { added: 3, removed: 1, binary: false });
  assert.equal(n.get("img.png")?.binary, true);
  assert.deepEqual(n.get("new.js"), { added: 5, removed: 0, binary: false });
  const added = parseAddedLines("diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1,0 +5,2 @@\n+one\n+two\n@@ -9 +20 @@\n-old\n+new\n+++ not-a-header-inside-content\n");
  assert.deepEqual(added.slice(0, 3), [{ file: "x.js", line: 5, text: "one" }, { file: "x.js", line: 6, text: "two" }, { file: "x.js", line: 20, text: "new" }]);
});

test("review: finds the risky parts of a hostile change, compared from the merge base", async () => {
  await makeRepo(hostile);
  const r = await reviewPack();
  assert.equal(r.base.ref, "main");
  assert.equal(r.level, "high");
  assert.equal(r.headline, "Needs a careful review");
  const paths = r.files.map((f) => f.path);
  assert.ok(!paths.includes("only-on-main.txt"), "changes that landed on main after the branch point are not part of this PR");
  assert.ok(paths.includes("src/auth/session.js") && paths.includes(".env") && paths.includes("package.json"));
  const ids = new Set(r.signals.map((s) => s.id));
  for (const id of ["secrets", "install-scripts", "lookalike", "url-deps", "ci-build", "env-file", "sensitive", "tests-deleted", "executable"]) assert.ok(ids.has(id), `signal ${id}`);
  assert.equal(r.signals[0].severity, "high", "most serious first");
  assert.ok(r.deps.some((d) => d.name === "lodahs" && d.flags.some((f) => /lodash/.test(f))));
  assert.ok(r.deps.some((d) => d.name === "foo" && d.flags.some((f) => /URL or git/.test(f))));
  assert.ok(r.signals.find((s) => s.id === "install-scripts")!.files[0].endsWith("postinstall"));
  assert.ok(r.signals.find((s) => s.id === "executable")!.files.includes("bin/run.sh"));
  assert.ok(r.checklist.some((c) => /install script/.test(c)));
});

test("review: secrets are reported by rule and place, never by value", async () => {
  await makeRepo(hostile);
  const r = await reviewPack();
  const hit = r.secrets.find((s) => s.rule === "aws-access-key");
  assert.ok(hit);
  assert.equal(hit!.file, "src/auth/session.js");
  assert.ok(hit!.line > 30);
  assert.ok(!JSON.stringify(r).includes(FAKE_KEY), "the key is nowhere in the result");
  assert.ok(!r.markdown.includes(FAKE_KEY));
  assert.ok(r.secrets.some((s) => s.rule === "env-file"));
});

test("review: reviewers come from CODEOWNERS and active knowledge, and the author is left out", async () => {
  await makeRepo(hostile);
  const r = await reviewPack();
  assert.deepEqual(r.reviewers.codeowners, [{ owner: "@alice", files: 1 }]);
  assert.ok(r.reviewers.authors.includes("Fran"));
  assert.ok(!r.reviewers.people.some((p) => p.name === "Fran"));
  assert.ok(r.reviewers.people.some((p) => p.name === "Alice"));
});

test("review: the Markdown comment is safe: marker for updating, no pings, no raw HTML from file names", async () => {
  await makeRepo(hostile);
  const md = (await reviewPack()).markdown;
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /## RepoMind review: Needs a careful review/);
  assert.ok(md.includes("`@alice`"), "owners are in code spans so nobody is notified");
  assert.ok(!/(^|[^`\\])@alice/.test(md.replace(/`[^`]*`/g, "")), "no bare @mention");
  const outsideCode = md.replace(/`[^`]*`/g, "");
  assert.ok(!/<b>|<\/b>|<script/i.test(outsideCode), "no HTML from file names outside code spans");
  assert.ok(md.length < 20_000);
  assert.match(md, /\| Secrets \| \d+ possible/);
  assert.match(md, /Nothing in the change was run/);
});

test("review: uncommitted and untracked work is included; a small tested change is not flagged high", async () => {
  await makeRepo(async (dir) => {
    await put(dir, { "src/util.js": BASE_FILES["src/util.js"] + "export const two = 2;\n", "src/util.test.js": BASE_FILES["src/util.test.js"] + "// covers two\n" });
    sh(dir, "Fran", 2, "commit", "-qam", "small");
    await put(dir, { "src/util.js": BASE_FILES["src/util.js"] + "export const two = 2;\nexport const three = 3;\n", "notes-untracked.md": "# todo\n" });
  });
  const r = await reviewPack("main");
  assert.ok(r.head.uncommitted >= 2);
  assert.ok(r.files.some((f) => f.path === "notes-untracked.md" && f.status === "A"));
  assert.ok(r.files.some((f) => f.path === "src/util.js"));
  assert.notEqual(r.level, "high");
  assert.ok(!r.signals.some((s) => s.severity === "high"));
  assert.equal(r.secrets.length, 0);
  assert.equal(r.tests.changed, 1);
});

test("review: nothing changed, bad refs and non-git folders", async () => {
  await makeRepo(async () => {});
  const none = await reviewPack("feature");
  assert.equal(none.summary.files, 0);
  assert.match(none.headline, /No changes compared with feature/);
  assert.match(none.markdown, /Nothing differs from `feature`/);
  await assert.rejects(() => reviewPack("--upload-pack=evil"), /Not a valid git ref/);
  await assert.rejects(() => reviewPack("no-such-branch"), /Unknown commit or branch/);
  const plain = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-plain-"));
  dirs.push(plain);
  await fs.writeFile(path.join(plain, "a.txt"), "hi");
  await openRepo(plain, { remember: false });
  await assert.rejects(() => reviewPack(), /needs a git repository/);
});

test("CLI: prints the Markdown, exits by --fail-on, explains a missing base", async () => {
  const dir = await makeRepo(hostile);
  const cli = path.resolve("bin/repomind-review.mjs");
  const ok = spawnSync("node", [cli, "--repo", dir, "--base", "main"], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.startsWith(MARKER));
  assert.match(ok.stderr, /review: high/);
  assert.ok(!ok.stdout.includes(FAKE_KEY));
  assert.equal(spawnSync("node", [cli, "--repo", dir, "--base", "main", "--fail-on", "high"], { encoding: "utf8" }).status, 1);
  assert.equal(spawnSync("node", [cli, "--repo", dir, "--base", "main", "--fail-on", "sometimes"], { encoding: "utf8" }).status, 2);
  const missing = spawnSync("node", [cli, "--repo", dir, "--base", "origin/nope"], { encoding: "utf8" });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /fetch-depth: 0/);
  const gh = path.join(dir, "..", "gh-out");
  const out = spawnSync("node", [cli, "--repo", dir, "--base", "main", "--github", "--out", path.join(dir, "..", "review.md")], { encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: gh, GITHUB_STEP_SUMMARY: gh + "-summary" } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(await fs.readFile(gh, "utf8"), /^level=high$/m);
  assert.match(await fs.readFile(gh + "-summary", "utf8"), /RepoMind review/);
  await fs.rm(gh, { force: true }); await fs.rm(gh + "-summary", { force: true }); await fs.rm(path.join(dir, "..", "review.md"), { force: true });
});

test("action.yml: inputs reach the shell through env, never by interpolation into scripts", async () => {
  const doc = parseYaml(await fs.readFile("action.yml", "utf8")) as any;
  assert.equal(doc.runs.using, "composite");
  assert.deepEqual(Object.keys(doc.inputs).sort(), ["base", "comment", "fail-on", "github-token"]);
  for (const step of doc.runs.steps) {
    if (step.run) assert.ok(!/\$\{\{/.test(step.run), `no expression inside the script of "${step.name}"`);
    if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}\b/, "third-party actions are pinned to a commit");
  }
  assert.ok(doc.runs.steps.some((s: any) => /npm ci --omit=dev --ignore-scripts/.test(s.run ?? "")), "installs without running dependency scripts");
});
