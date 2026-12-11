// Dependency graph resolution across JS/TS, Python, Go and Rust.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { dependencyGraph, dependentsOf } = await import("../server/tools/graph.ts");

let dir = "";
const files: Record<string, string> = {
  "tsconfig.json": `{ // comment allowed
    "compilerOptions": { "baseUrl": ".", "paths": { "@lib/*": ["src/lib/*"] }, }
  }`,
  "src/main.ts": `import { a } from "./a.js";\nimport util from "@lib/util";\nimport React from "react";\n// import fake from "./nope";\nconst x = await import("./lazy");`,
  "src/a.ts": `export * from "./b";\nimport "@scope/pkg/sub";`,
  "src/b.ts": `import { a } from "./a"; // cycle a <-> b`,
  "src/lazy/index.ts": `export const lazy = 1;`,
  "src/lib/util.ts": `const fs = require("node:fs");`,
  "src/broken.ts": `import x from "./does-not-exist";`,
  "py/app/__init__.py": ``,
  "py/app/main.py": `from .models import User\nfrom app import helpers\nimport requests`,
  "py/app/models.py": `# from .main import nothing`,
  "py/app/helpers.py": ``,
  "rs/src/main.rs": `mod net;\nmod ui;\nuse crate::net::client::Client;`,
  "rs/src/net/mod.rs": `pub mod client;`,
  "rs/src/net/client.rs": `use super::super::ui::Theme;\n#[cfg(test)]\nmod tests {\n    use super::*;\n}`,
  "rs/src/ui.rs": `pub struct Theme;`,
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-graph-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

const has = (g: any, from: string, to: string) => g.edges.some((e: any) => e.from === from && e.to === to);

test("JS/TS: relative, .js→.ts, index, dynamic import and tsconfig paths", async () => {
  const g = await dependencyGraph();
  assert.ok(has(g, "src/main.ts", "src/a.ts"), "./a.js resolves to a.ts");
  assert.ok(has(g, "src/main.ts", "src/lib/util.ts"), "@lib alias");
  assert.ok(has(g, "src/main.ts", "src/lazy/index.ts"), "dynamic import + index");
  assert.ok(has(g, "src/a.ts", "src/b.ts"), "export * from");
  assert.ok(!g.edges.some((e: any) => e.to.includes("nope")), "commented-out import ignored");
});

test("JS/TS: externals are package names, broken imports are reported", async () => {
  const g = await dependencyGraph();
  const ext = g.external.map((e: any) => e.name);
  for (const name of ["react", "@scope/pkg", "node:fs"]) assert.ok(ext.includes(name), name);
  assert.ok(g.unresolved.some((u: any) => u.file === "src/broken.ts" && u.spec === "./does-not-exist"));
});

test("Python: relative and package imports", async () => {
  const g = await dependencyGraph();
  assert.ok(has(g, "py/app/main.py", "py/app/models.py"));
  assert.ok(g.external.some((e: any) => e.name === "requests"));
});

test("Rust: mod declarations, crate:: and super:: paths, inline test modules", async () => {
  const g = await dependencyGraph();
  const declares = g.edges.find((e: any) => e.from === "rs/src/main.rs" && e.to === "rs/src/net/mod.rs");
  assert.equal(declares?.kind, "declares");
  assert.ok(has(g, "rs/src/main.rs", "rs/src/net/client.rs"), "use crate::net::client");
  assert.ok(has(g, "rs/src/net/client.rs", "rs/src/ui.rs"), "super::super::ui");
  assert.ok(!has(g, "rs/src/net/client.rs", "rs/src/net/mod.rs"), "indented `use super::*` is the file itself");
});

test("cycles and blast radius", async () => {
  const g = await dependencyGraph();
  assert.deepEqual(g.cycles, [["src/a.ts", "src/b.ts"]]);
  const deps = dependentsOf(g, "src/b.ts").map((d) => d.id);
  assert.deepEqual(deps.sort(), ["src/a.ts", "src/main.ts"]);
});
