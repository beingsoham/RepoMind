// Context Pack: budget, file choice, secret safety and formats.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { buildContextPack, estimateTokens } = await import("../server/tools/contextpack.ts");
const { findBinary } = await import("../server/tools/secrets.ts");

const KEY = ["AKIA", "Q3ZXQW7RT4KLYMQB"].join(""); // built at runtime: no key-shaped string in RepoMind's source
let dir = "";

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-pack-"));
  const files: Record<string, string> = {
    "README.md": "# Shop\n\n![badge](x.svg)\n\nA tiny shop API that sells hats and tracks orders for small stores.\n",
    "package.json": JSON.stringify({ name: "shop", scripts: { dev: "node src/index.js" }, dependencies: { express: "4" } }),
    "src/index.js": `const db = require("./db");\nconst orders = require("./orders");\napp.get("/orders", orders.list);`,
    "src/db.js": `module.exports = { url: process.env.DATABASE_URL };`,
    "src/orders.js": `const db = require("./db");\nexports.list = () => db;`,
    "src/config.js": `const db = require("./db");\nconst aws = "${KEY}";\nmodule.exports = { aws };`,
    "src/big.js": `const db = require("./db");\n` + "// filler line to make this file large\n".repeat(4000),
    ".env": `DATABASE_URL=postgres://user:hunter2@localhost/shop`,
    "certs/server.key": "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
    "package-lock.json": "{}",
    "src/orders.test.js": `const o = require("./orders");`,
  };
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  execFileSync("git", ["-C", dir, "init", "-q"]);
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("facts section: about, stack, structure, how to run, env vars, routes", async () => {
  const r = await buildContextPack({ mode: "key", budget: 32_000, format: "markdown" });
  assert.match(r.content, /^# .*: context pack/);
  assert.match(r.content, /## About\n\nA tiny shop API/);
  assert.match(r.content, /Technologies: .*Express/);
  assert.match(r.content, /`npm run dev`/);
  assert.match(r.content, /DATABASE_URL \(read in src\/db\.js/);
  assert.match(r.content, /GET \/orders → orders\.list \(src\/index\.js:3\)/);
});

test("never includes .env, keys, lockfiles or tests by default", async () => {
  const r = await buildContextPack({ mode: "all", budget: 200_000, format: "markdown" });
  const paths = r.files.map((f) => f.path);
  for (const p of [".env", "certs/server.key", "package-lock.json", "src/orders.test.js"]) assert.ok(!paths.includes(p), p);
  assert.ok(!r.content.includes("hunter2"), ".env values never leak");
  assert.ok(paths.includes("src/db.js"));
});

test("secret lines are replaced", { skip: !findBinary("gitleaks") && "gitleaks not installed" }, async () => {
  const r = await buildContextPack({ mode: "all", budget: 200_000, format: "markdown" });
  assert.ok(!r.content.includes(KEY));
  assert.match(r.content, /\[line removed by RepoMind: possible secret\]/);
  assert.ok(r.redactedLines >= 1);
});

test("stays within the token budget and skips files that don't fit", async () => {
  const r = await buildContextPack({ mode: "all", budget: 4_000, format: "markdown" });
  assert.ok(r.tokens <= 4_000 + 50, `${r.tokens} tokens`);
  assert.equal(r.tokens, estimateTokens(r.content));
  assert.ok(r.skipped.some((s) => s.path === "src/big.js"));
});

test("focus mode brings in what the file imports and what imports it", async () => {
  const r = await buildContextPack({ mode: "focus", focus: ["src/orders.js"], budget: 32_000, format: "markdown" });
  const byPath = Object.fromEntries(r.files.map((f) => [f.path, f.reason]));
  assert.equal(byPath["src/orders.js"], "you picked it");
  assert.match(byPath["src/db.js"], /imported by orders\.js/);
  assert.match(byPath["src/index.js"], /imports orders\.js/);
  assert.ok(!("src/config.js" in byPath), "unrelated files stay out");
});

test("XML format wraps files in <file> tags", async () => {
  const r = await buildContextPack({ mode: "focus", focus: ["src/db.js"], budget: 32_000, format: "xml" });
  assert.match(r.content, /^<repository name="[^"]+">/);
  assert.match(r.content, /<file path="src\/db\.js">\nmodule\.exports/);
  assert.match(r.content, /<\/repository>\n$/);
});
