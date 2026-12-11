// Good First Files and Docs Drift Check.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { goodFirstFiles } = await import("../server/tools/firstfiles.ts");
const { docsDrift } = await import("../server/tools/docsdrift.ts");

let dir = "";
const filler = (n: number) => Array.from({ length: n }, (_, i) => `// line ${i}`).join("\n");
const files: Record<string, string> = {
  "package.json": JSON.stringify({ scripts: { dev: "node src/app.js", test: "node --test" } }),
  Makefile: "build:\n\techo build\n.PHONY: build\n",
  ".env.example": "PORT=\n",
  "src/app.js": `const core = require("./core");\nconst util = require("./util");\napp.get("/api/users", list);\napp.listen(process.env.PORT);\nconst key = process.env.STRIPE_KEY;\n` + filler(20),
  "src/core.js": filler(40),
  "src/a.js": `require("./core");\n` + filler(20), "src/b.js": `require("./core");\n` + filler(20),
  "src/c.js": `require("./core");\n` + filler(20), "src/d.js": `require("./core");\n` + filler(20),
  "src/util.js": `// TODO: handle empty input\n// mentions TODO/FIXME in prose are not tasks\nconst s = "TODO: not a comment";\n` + filler(25),
  "src/util.test.js": `require("./util");`,
  "src/tiny.js": "x",
  "src/config.js": `const TOKEN_VAR = "GH_TOKEN";\nprocess.env[TOKEN_VAR];\n` + filler(15),
  "README.md": [
    "# Demo", "",
    "Run `npm run dev` or `npm run serve`.", // serve is missing
    "Build with `make build`, deploy with `make deploy`.", // deploy is missing
    "Set `DATABASE_URL` in your environment.", // never read
    "Set `GH_TOKEN` in your environment.", // read indirectly via a constant: not drift
    "See [the guide](docs/guide.md) and [setup](docs/missing.md).", // missing link
    "Edit `src/old-name.js` to change it.", // folder exists, file doesn't
    "The release has `./install.sh` and builds to `target/release/app`.", // outside the repo: ignored
    "Call `GET /api/users` or `GET /api/user/:id`.", // second one is drift (same prefix)
    "Upstream offers `POST /partner/refresh`.", // other service's API: ignored
  ].join("\n"),
  "docs/guide.md": "# Guide",
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-drift-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("good first files: small, tested, few dependents rank high; hubs and tiny files don't", async () => {
  const r = await goodFirstFiles();
  const util = r.files.find((f) => f.path === "src/util.js")!;
  assert.ok(util, "util.js is a candidate");
  assert.deepEqual(util.tests, ["src/util.test.js"]);
  assert.ok(util.reasons.some((x) => /covered by 1 test file/.test(x)));
  assert.equal(r.files[0].path, "src/util.js", "tested + few dependents + a TODO ranks first");
  const core = r.files.find((f) => f.path === "src/core.js")!;
  assert.ok(core.score < util.score);
  assert.ok(!r.files.some((f) => f.path === "src/tiny.js"), "too small to be interesting");
});

test("TODOs: only real task notes in comments", async () => {
  const { todos } = await goodFirstFiles();
  assert.deepEqual(todos.map((t) => [t.file, t.line, t.text]), [["src/util.js", 1, "handle empty input"]]);
});

test("docs drift: catches missing scripts, make targets, env vars, links, files and routes", async () => {
  const r = await docsDrift();
  const got = r.drift.map((d) => `${d.kind}:${d.mention}`).sort();
  assert.deepEqual(got, [
    "env-var:DATABASE_URL",
    "file:docs/missing.md",
    "file:src/old-name.js",
    "make-target:make deploy",
    "route:GET /api/user/:id",
    "script:npm run serve",
  ]);
  assert.equal(r.drift.find((d) => d.kind === "script")!.line, 3);
});

test("docs drift: lists variables the code reads that no doc mentions", async () => {
  const r = await docsDrift();
  assert.deepEqual(r.undocumentedVars.map((v) => v.name), ["STRIPE_KEY"]);
});
