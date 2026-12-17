// Contributor Hub: task finder, setup guide, CONTRIBUTING.md, who to ask (CODEOWNERS + git), issue matching.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { contributionFinder, contributorSetup, contributingDoc, cleanRemote, parseRemote } = await import("../server/tools/contribute.ts");
const { whoToAsk, parseCodeowners, ownersFor } = await import("../server/tools/whoask.ts");
const { matchIssue, words } = await import("../server/tools/issuematch.ts");

const dirs: string[] = [];
after(async () => { for (const d of dirs) await fs.rm(d, { recursive: true, force: true }); });

interface Commit { who: string; daysAgo: number; files: Record<string, string>; msg?: string }
async function makeRepo(files: Record<string, string>, commits: Commit[] = [], remote?: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-contrib-"));
  dirs.push(dir);
  const write = async (rel: string, body: string) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), body); };
  const git = (env: Record<string, string>, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env: { ...process.env, ...env }, stdio: "pipe" });
  git({}, "init", "-q");
  if (remote) git({}, "remote", "add", "origin", remote);
  const commit = (who: string, daysAgo: number, msg: string) => {
    const date = new Date(Date.now() - daysAgo * 86400_000).toISOString();
    const env = { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who}@x.dev`, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who}@x.dev`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    git(env, "add", "-A"); git(env, "commit", "-qm", msg);
  };
  for (const [p, b] of Object.entries(files)) await write(p, b);
  commit("Ada", 400, "init");
  for (const c of commits) { for (const [p, b] of Object.entries(c.files)) await write(p, b); commit(c.who, c.daysAgo, c.msg ?? "change"); }
  await openRepo(dir, { remember: false });
  return dir;
}

const BASE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "demo", scripts: { test: "node --test", lint: "eslint .", dev: "node src/index.js" } }),
  "src/auth/session.js": `const ttl = 60;\nexport function refreshToken(user) {\n  // TODO: handle expired refresh token properly\n  return user.token + "x";\n}\n`,
  "src/auth/login.js": `import { refreshToken } from "./session.js";\n\n/** Log a user in. */\nexport function login(user) {\n  return refreshToken(user);\n}\n`,
  "src/billing/invoice.js": `export function makeInvoice(items) {\n  let total = 0;\n  for (const i of items) total += i.price * i.qty;\n  return { total, count: items.length };\n}\nexport class Ledger { add() {} }\n`,
  "src/billing/invoice.test.js": `import { makeInvoice } from "./invoice.js";\nmakeInvoice([]);\n`,
  "README.md": "# demo\n\nRun `npm run build` to build it.\n",
};

test("finder: finds TODO notes, untested files, undocumented exports and stale docs", async () => {
  await makeRepo(BASE);
  const r = await contributionFinder();
  assert.ok(r.counts.todo >= 1, "TODO note");
  const todo = r.tasks.find((t) => t.kind === "todo")!;
  assert.equal(todo.file, "src/auth/session.js");
  assert.equal(todo.line, 3);
  assert.match(todo.title, /expired refresh token/);
  assert.ok(r.tasks.some((t) => t.kind === "tests" && t.file === "src/auth/session.js"), "session.js has no test");
  assert.ok(!r.tasks.some((t) => t.kind === "tests" && t.file === "src/billing/invoice.js"), "invoice.js is tested");
  assert.ok(r.tasks.some((t) => t.kind === "document" && /refreshToken/.test(t.title)), "undocumented export");
  assert.ok(!r.tasks.some((t) => t.kind === "document" && /`login`/.test(t.title)), "login has a doc comment");
  assert.ok(r.tasks.some((t) => t.kind === "docs-fix" && /build/.test(t.title)), "README mentions a missing script");
  assert.equal(r.testCommand, "npm test");
  for (const t of r.tasks) { assert.ok(t.steps.length > 0); assert.ok([15, 30, 60, 120, 240].includes(t.minutes)); assert.equal(t.id, `${t.kind}:${t.file}:${t.line ?? ""}`); }
  assert.ok(r.languages.some((l) => l.name === "JavaScript"));
});

test("finder: ignores bare TODO markers and strings that only contain the word", async () => {
  await makeRepo({ ...BASE, "src/x.js": `const s = "TODO: not a comment, it is a string";\n// TODO:\n// TODO: ok\n// FIXME: handle the empty list case\n` });
  const r = await contributionFinder();
  const titles = r.tasks.filter((t) => t.file === "src/x.js" && t.kind === "todo").map((t) => t.title);
  assert.deepEqual(titles, ["FIXME: handle the empty list case"]);
});

test("finder: works on a folder with no git and no code", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-contrib-"));
  dirs.push(dir);
  await fs.writeFile(path.join(dir, "notes.txt"), "hello");
  await openRepo(dir, { remember: false });
  const r = await contributionFinder();
  assert.equal(r.tasks.length, 0);
});

test("setup: fork + clone steps for GitHub, commands from package.json, tokens removed from the remote", async () => {
  await makeRepo(BASE, [], "https://ghp_SECRET123@github.com/acme/demo.git");
  const s = await contributorSetup();
  assert.equal(s.remote, "https://github.com/acme/demo.git");
  assert.equal(s.host, "github");
  assert.ok(!JSON.stringify(s).includes("SECRET123"));
  assert.deepEqual(s.steps[0].commands, ["gh repo fork acme/demo --clone"]);
  assert.equal(s.commands.test, "npm test");
  assert.equal(s.commands.lint, "npm run lint");
  assert.equal(s.commands.dev, "npm run dev");
  assert.ok(s.steps.some((x) => x.commands.includes("npm test")));
  assert.ok(s.steps.some((x) => x.commands.some((c) => c.startsWith("git switch -c"))));
  assert.ok(s.steps.at(-1)!.commands.includes("gh pr create --fill"));
  assert.ok(s.checklist.some((c) => c.command === "npm test"));
});

test("setup: detects conventional commit style from history", async () => {
  const commits: Commit[] = Array.from({ length: 8 }, (_, i) => ({ who: "Ada", daysAgo: 300 - i, files: { [`f${i}.txt`]: String(i) }, msg: i % 2 ? `fix(core): thing ${i}` : `feat: thing ${i}` }));
  await makeRepo(BASE, commits);
  const s = await contributorSetup();
  assert.equal(s.commitStyle, "conventional");
  assert.ok(s.steps.some((x) => x.commands.some((c) => c.includes("fix(scope)"))));
});

test("remote helpers: strip credentials, parse hosts", () => {
  assert.equal(cleanRemote("https://user:pw@gitlab.com/a/b.git"), "https://gitlab.com/a/b.git");
  assert.equal(cleanRemote("git@github.com:a/b.git"), "git@github.com:a/b.git");
  assert.deepEqual(parseRemote("git@github.com:a/b.git"), { host: "github", owner: "a", name: "b" });
  assert.deepEqual(parseRemote("https://gitlab.com/a/b"), { host: "gitlab", owner: "a", name: "b" });
  assert.equal(parseRemote("not a url").host, "other");
});

test("CONTRIBUTING.md: built from facts, flags an existing file, no invented claims", async () => {
  await makeRepo({ ...BASE, "SECURITY.md": "report privately" }, [], "https://github.com/acme/demo.git");
  const d = await contributingDoc();
  assert.equal(d.filename, "CONTRIBUTING.md");
  assert.equal(d.exists, false);
  assert.match(d.content, /^<!-- Generated by RepoMind/);
  assert.match(d.content, /# Contributing to demo/);
  assert.match(d.content, /gh repo fork acme\/demo --clone/);
  assert.match(d.content, /\| Test \| `npm test` \|/);
  assert.match(d.content, /SECURITY\.md/);
  assert.match(d.content, /TODO\/FIXME note/);
  assert.ok(!/Co-Authored|undefined|\[object/.test(d.content));
  await makeRepo({ ...BASE, "CONTRIBUTING.md": "# hi" });
  assert.equal((await contributingDoc()).exists, true);
});

test("who to ask: CODEOWNERS matching follows GitHub rules (last match wins, anchors, folders, **)", () => {
  const rules = parseCodeowners(`# comment\n* @everyone\n*.js @js-team\n/docs/ @docs-team\ndocs/internal/** @secret\n/src/auth/ @alice @bob  # trailing comment\n/src/auth/legacy.js\napps/*/config.json @ops\n`);
  assert.deepEqual(ownersFor(rules, "README.md")?.owners, ["@everyone"]);
  assert.deepEqual(ownersFor(rules, "lib/deep/x.js")?.owners, ["@js-team"]);
  assert.deepEqual(ownersFor(rules, "docs/a.md")?.owners, ["@docs-team"]);
  assert.deepEqual(ownersFor(rules, "docs/internal/x.md")?.owners, ["@secret"]);
  assert.deepEqual(ownersFor(rules, "src/auth/login.js")?.owners, ["@alice", "@bob"]);
  assert.deepEqual(ownersFor(rules, "src/auth/legacy.js")?.owners, [], "a rule with no owners clears ownership");
  assert.deepEqual(ownersFor(rules, "apps/web/config.json")?.owners, ["@ops"]);
  assert.deepEqual(ownersFor(rules, "apps/web/deep/config.json")?.owners, ["@js-team"].slice(0, 0).concat(["@everyone"]));
  assert.equal(ownersFor(parseCodeowners("/only/here @x"), "other/file.js"), null);
});

test("who to ask: hostile CODEOWNERS patterns can't hang the server", () => {
  const evil = "/" + "**/a*".repeat(60) + " @x\n" + "*".repeat(250) + "b @y\n";
  const rules = parseCodeowners(evil + "x".repeat(400) + " @z\n");
  const t = Date.now();
  ownersFor(rules, "a/".repeat(30) + "file.js");
  assert.ok(Date.now() - t < 1000, "matching stayed fast");
  assert.ok(rules.every((r) => r.pattern.length <= 300));
});

test("who to ask: ranks by recent knowledge, marks quiet people, reads CODEOWNERS", async () => {
  await makeRepo(
    { ...BASE, ".github/CODEOWNERS": "/src/billing/ @acme/billing\n" },
    [
      { who: "Old", daysAgo: 700, files: { "src/billing/invoice.js": BASE["src/billing/invoice.js"] + "// a\n".repeat(80) } },
      { who: "Bea", daysAgo: 20, files: { "src/billing/invoice.js": BASE["src/billing/invoice.js"] + "// b\n".repeat(40) } },
      { who: "Cy", daysAgo: 5, files: { "src/billing/tax.js": "export const tax = 1;\n".repeat(20) } },
      { who: "dependabot[bot]", daysAgo: 3, files: { "src/billing/bot.js": "x\n".repeat(50) } },
    ],
  );
  const w = await whoToAsk("src/billing");
  assert.equal(w.kind, "folder");
  assert.deepEqual(w.reviewers?.owners, ["@acme/billing"]);
  assert.equal(w.reviewers?.source, ".github/CODEOWNERS");
  assert.ok(!w.people.some((p) => /bot/.test(p.name)), "bots are ignored");
  assert.ok(w.askFirst.length >= 1 && w.askFirst.every((p) => p.active));
  assert.ok(!w.askFirst.some((p) => p.name === "Old"));
  const old = w.people.find((p) => p.name === "Old");
  assert.equal(old?.active, false);
  assert.equal(w.quiet, false);

  const file = await whoToAsk("src/billing/tax.js");
  assert.equal(file.kind, "file");
  assert.equal(file.people[0].name, "Cy");
  assert.equal(file.people[0].share, 100);

  const stale = await whoToAsk("src/billing/invoice.js");
  assert.ok(stale.people.length >= 2);
  assert.ok(stale.notes.some((n) => /can't see how fast reviews/.test(n)));
});

test("who to ask: everyone quiet → says so; no CODEOWNERS → says so; bad paths refused", async () => {
  await makeRepo(BASE, [{ who: "Old", daysAgo: 500, files: { "src/auth/session.js": BASE["src/auth/session.js"] + "// more\n" } }]);
  const w = await whoToAsk("./src/auth/");
  assert.equal(w.quiet, true);
  assert.equal(w.askFirst.length, 0);
  assert.ok(w.notes.some((n) => /quiet for six months/.test(n)));
  assert.ok(w.notes.some((n) => /no CODEOWNERS/.test(n)));
  await assert.rejects(() => whoToAsk("../../etc/passwd"), /isn't in the repository/);
  await assert.rejects(() => whoToAsk("nope/missing.js"), /isn't in the repository/);
  await assert.rejects(() => whoToAsk("   "), /Give a file/);
});

test("issue match: files named in the issue and stack traces rank first, with the right line", async () => {
  await makeRepo(BASE);
  const r = await matchIssue(`Login crashes\n\nTypeError: cannot read token\n    at refreshToken (src/auth/session.js:4:21)\n    at login (src/auth/login.js:5:10)`);
  assert.equal(r.confidence, "high");
  assert.equal(r.results[0].path, "src/auth/session.js");
  assert.ok(r.results[0].namedInIssue);
  assert.equal(r.results[0].lines[0].line, 4);
  assert.match(r.results[0].lines[0].text, /user\.token/);
  assert.ok(r.results.some((m) => m.path === "src/auth/login.js"));
  assert.ok(r.results.every((m) => !/\.test\./.test(m.path)), "tests are not suspects");
  assert.equal(r.branch, "login-crashes");
});

test("issue match: finds code by function names and plain words, lists tests and dependents", async () => {
  await makeRepo(BASE);
  const byName = await matchIssue("The `makeInvoice` helper returns the wrong total when quantity is zero");
  assert.equal(byName.results[0].path, "src/billing/invoice.js");
  assert.ok(byName.results[0].reasons.some((x) => /defines `makeInvoice`/.test(x)));
  assert.deepEqual(byName.results[0].tests, ["src/billing/invoice.test.js"]);
  const byWords = await matchIssue("Refresh token expired and the user stays logged in; expired refresh token is not handled");
  assert.equal(byWords.results[0].path, "src/auth/session.js");
  assert.equal(byWords.results[0].dependents, 1);
});

test("issue match: input checks and honest results when nothing matches", async () => {
  await makeRepo(BASE);
  await assert.rejects(() => matchIssue("hi"), /Paste the issue/);
  await assert.rejects(() => matchIssue("the and for with that this"), /searchable/);
  const none = await matchIssue("zzqxv quuxplorb frobnicate wibblewobble");
  assert.equal(none.results.length, 0);
  assert.ok(none.notes.some((n) => /Nothing in the code matched/.test(n)));
  assert.ok(none.notes.some((n) => /keyword matching/i.test(n)));
  const huge = await matchIssue("refresh ".repeat(10_000));
  assert.ok(huge.results.length >= 0);
  assert.deepEqual(words("refreshToken_expiry HTTPServer"), ["refresh", "token", "expiry", "http", "server"]);
});

test("issue match: a path outside the repo in the issue is just text, never read", async () => {
  await makeRepo(BASE);
  const r = await matchIssue("Crash reading /etc/passwd and ../../secrets.json while calling refreshToken in session.js");
  assert.ok(r.results.every((m) => !m.path.startsWith("/") && !m.path.includes("..")));
  assert.equal(r.results[0].path, "src/auth/session.js");
});
