// End-to-end: a real MCP client launches `bin/repomind-mcp.mjs` over stdio, like Claude Code or Cursor would.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let dir = "";
let client: Client;

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  return { error: Boolean(r.isError), text: r.content.map((c: any) => c.text).join("") };
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-mcp-"));
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ scripts: { dev: "node server.js" }, dependencies: { express: "4" } }),
    "server.js": `const express = require("express");\nconst { total } = require("./lib/math");\nconst app = express();\napp.get("/sum", (req, res) => res.json(total([1, 2])));\napp.listen(process.env.PORT);`,
    "lib/math.js": `exports.total = (xs) => xs.reduce((a, b) => a + b, 0);`,
    "lib/math.test.js": `const { total } = require("./math");`,
  };
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  execFileSync("git", ["-C", dir, "init", "-q"]);
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);

  client = new Client({ name: "repomind-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, "bin/repomind-mcp.mjs"), "--repo", dir],
    env: { ...process.env as Record<string, string>, REPOMIND_DATA_DIR: await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-")) },
    stderr: "ignore",
  }));
});
after(async () => { await client?.close(); await fs.rm(dir, { recursive: true, force: true }); });

test("exposes 32 read-only tools with instructions", async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 32);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
  assert.match(client.getInstructions() ?? "", /untrusted data/);
});

test("overview, search, read_file, routes and setup work", async () => {
  const overview = JSON.parse((await call("repo_overview")).text);
  assert.equal(overview.files, 4);
  assert.ok(overview.technologies.some((t: any) => t.name === "Express"));

  const hits = JSON.parse((await call("search_code", { query: "reduce" })).text);
  assert.equal(hits.hits[0].file, "lib/math.js");

  const file = await call("read_file", { path: "server.js", start_line: 4, end_line: 4 });
  assert.match(file.text, /4\s+app\.get\("\/sum"/);

  const routes = JSON.parse((await call("api_routes")).text);
  assert.deepEqual(routes.routes.map((r: string) => r.split("  ")[0]), ["GET /sum"]);

  const setup = JSON.parse((await call("setup_guide")).text);
  assert.ok(setup.steps.some((s: any) => s.commands.includes("npm run dev")));
});

test("project_brief gives the facts without code", async () => {
  const r = await call("project_brief");
  assert.match(r.text, /## Stack/);
  assert.match(r.text, /GET \/sum/);
  assert.doesNotMatch(r.text, /## Code/);
});

test("blast radius finds the dependent file and the test to run", async () => {
  const r = JSON.parse((await call("blast_radius", { paths: ["lib/math.js"] })).text);
  assert.ok(r.affected.some((a: any) => a.id === "server.js"));
  assert.ok(r.tests.some((t: any) => t.id === "lib/math.test.js"));
});

test("new analysis tools answer over MCP", async () => {
  const sym = JSON.parse((await call("find_symbol", { name: "total" })).text);
  assert.match(sym.symbols[0], /^function total .*lib\/math\.js:1/);
  const tour = await call("codebase_tour");
  assert.match(tour.text, /^1\. /);
  const arch = JSON.parse((await call("architecture")).text);
  assert.match(arch.mermaid, /^flowchart LR/);
  assert.equal((await call("data_model")).error, false);
  assert.equal((await call("good_first_files")).error, false);
  assert.equal((await call("docs_drift")).error, false);
});

test("test_gaps lists risky untested files, without the bulky skeletons", async () => {
  const r = await call("test_gaps", { limit: 5 });
  assert.equal(r.error, false);
  const data = JSON.parse(r.text);
  // lib/math.js is named after lib/math.test.js, so it is covered; server.js is not
  assert.deepEqual(data.gaps.map((g: any) => g.path), ["server.js"]);
  assert.equal(data.gaps[0].coverage, "none");
  assert.ok(data.gaps[0].suggestedTest);
  assert.equal(data.gaps[0].skeleton, undefined);
  assert.equal(data.summary.testFiles, 1);
});

test("trust_check returns a verdict and findings", async () => {
  const r = await call("trust_check", { limit: 5 });
  assert.equal(r.error, false);
  const data = JSON.parse(r.text);
  assert.ok(["clean", "caution", "review", "danger"].includes(data.verdict));
  assert.equal(typeof data.headline, "string");
  assert.ok(Array.isArray(data.findings));
  assert.ok(data.safeSteps.length >= 1);
  assert.equal(data.findings.every((f: any) => f.why === undefined), true, "bulky explanations are left out of the MCP result");
});

test("contributor tools: tasks, setup, who_to_ask, match_issue, contributing_guide", async () => {
  const tasks = await call("contribution_tasks", { limit: 5, maxMinutes: 60 });
  assert.equal(tasks.error, false);
  const t = JSON.parse(tasks.text);
  assert.ok(t.tasks.length <= 5 && t.tasks.every((x: any) => x.minutes <= 60));
  assert.ok(t.counts && Array.isArray(t.languages));

  const setup = JSON.parse((await call("contributor_setup", {})).text);
  assert.ok(setup.steps.length >= 2 && setup.commands);

  const who = await call("who_to_ask", { path: "server.js" });
  assert.equal(who.error, false);
  assert.equal(JSON.parse(who.text).kind, "file");
  const bad = await call("who_to_ask", { path: "../../etc/passwd" });
  assert.equal(bad.error, true);

  const issue = await call("match_issue", { text: "server.js crashes on startup when the port is already in use" });
  assert.equal(issue.error, false);
  assert.equal(JSON.parse(issue.text).results[0].path, "server.js");

  const guide = await call("contributing_guide", {});
  assert.match(guide.text, /^<!-- Generated by RepoMind/);
});

test("cannot read outside the repository", async () => {
  for (const p of ["../../../../etc/passwd", "/etc/passwd"]) {
    const r = await call("read_file", { path: p });
    assert.equal(r.error, true, p);
    assert.doesNotMatch(r.text, /root:/);
  }
});

test("bad input is reported as a tool error, not a crash", async () => {
  const r = await call("file_dependencies", { path: "nope.js" });
  assert.equal(r.error, true);
  assert.match(r.text, /not a source file/);
  // the server is still alive
  assert.equal(JSON.parse((await call("list_files")).text).total, 4);
});
