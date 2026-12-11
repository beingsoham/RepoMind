// HTML Report: self-contained, no scripts, and hostile repo content is escaped.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { buildReport } = await import("../server/tools/report.ts");

let dir = "";
const EVIL = `<img src=x onerror=alert(1)>`;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-report-"));
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ scripts: { dev: `node app.js && echo "${EVIL}"` } }),
    "README.md": `# Demo\n\n<script>alert("readme")</script> A demo app that does things for tests.`,
    "app.js": `const { x } = require("./lib/x");\napp.get("/a/<script>", h);\nprocess.env.SECRET_THING;`,
    "lib/x.js": "exports.x = 1;",
    [`lib/${EVIL.replace(/[/]/g, "")}.js`]: `require("./x");`,
  };
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("one self-contained file: no scripts, no external resources, strict CSP", async () => {
  const { html } = await buildReport();
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /(src|href)="https?:/);
});

test("repository text is escaped everywhere", async () => {
  const { html } = await buildReport();
  assert.ok(!html.includes(EVIL), "raw tag from a file name or script must not appear");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"), "it appears escaped instead");
  assert.doesNotMatch(html, /<script>alert/);
});

test("only the requested sections are included", async () => {
  const r = await buildReport(["overview", "run"]);
  assert.deepEqual(r.sections, ["overview", "run"]);
  assert.doesNotMatch(r.html, /id="architecture"/);
  assert.match(r.html, /SECRET_THING/);
});
