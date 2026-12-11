// Dead code: entry detection, reachability, unused exports and unused dependencies.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { deadCode } = await import("../server/tools/deadcode.ts");

let dir = "";
const files: Record<string, string | Buffer> = {
  "package.json": JSON.stringify({
    main: "dist/lib.js",
    scripts: { dev: "concurrently vite", gen: "node tools/gen.mjs" },
    dependencies: { react: "1", "left-pad": "1", "@fontsource/inter": "1" },
    devDependencies: { "unused-tool": "1", concurrently: "1", typescript: "5" },
  }),
  "index.html": `<script type="module" src="/src/app.tsx"></script>`,
  "src/app.tsx": `import React from "react";\nimport { used, type Shape } from "./util";\nimport * as all from "./ns";\nimport "./barrel";\nconst lazy = () => import("./lazy");`,
  "src/util.ts": `export const used = 1;\nexport function unusedFn() {}\nexport type Shape = { a: 1 };\nexport interface NeverUsed {}`,
  "src/ns.ts": `export const a = 1;\nexport const b = 2;`,
  "src/barrel.ts": `export * from "./inner";`,
  "src/inner.ts": `export const viaBarrel = 1;`,
  "src/lazy.ts": `export const lazyThing = 1;`,
  "src/lib.ts": `export const publicApi = 1;`,                 // package main → dist/lib.js → src/lib.ts
  "src/orphan.ts": `import { helper } from "./orphan-helper";`, // nobody imports it
  "src/orphan-helper.ts": `export const helper = 1;`,           // only imported by dead code
  "src/pages/About.tsx": `export default function About() {}`,  // no Next.js → not an entry
  "src/style.css": `@import "@fontsource/inter";`,
  "tools/gen.mjs": `console.log(1)`,                            // referenced from package.json scripts
  "src/app.test.ts": `import { used } from "./util";`,
  "media/sample.ts": Buffer.from([0x47, 0x00, 0x11, 0x00, 0xff]),   // MPEG-TS, not TypeScript
  "crate/src/main.rs": `const DATA: &str = include_str!("../assets/data.js");\nfn main() {}`,
  "crate/assets/data.js": `export const x = 1;`,
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-dead-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

test("unreachable files: no importers vs only used by dead code", async () => {
  const r = await deadCode();
  const byPath = Object.fromEntries(r.unusedFiles.map((f) => [f.path, f.reason]));
  assert.equal(byPath["src/orphan.ts"], "no-importers");
  assert.equal(byPath["src/orphan-helper.ts"], "dead-chain");
  assert.equal(byPath["src/pages/About.tsx"], "no-importers", "pages/ is not special without a file-routing framework");
});

test("entry points are recognised", async () => {
  const unused = new Set((await deadCode()).unusedFiles.map((f) => f.path));
  for (const p of ["src/app.tsx", "src/lib.ts", "src/lazy.ts", "src/inner.ts", "src/app.test.ts", "crate/assets/data.js", "tools/gen.mjs"]) {
    assert.ok(!unused.has(p), `${p} should be reachable`);
  }
  assert.ok(!unused.has("media/sample.ts"), "binary .ts files are not analysed");
});

test("unused exports respect named, namespace, barrel and type imports", async () => {
  const r = await deadCode();
  const names = r.unusedExports.map((e) => `${e.file}:${e.name}:${e.kind}`);
  assert.ok(names.includes("src/util.ts:unusedFn:value"));
  assert.ok(names.includes("src/util.ts:NeverUsed:type"));
  for (const used of ["src/util.ts:used", "src/util.ts:Shape", "src/ns.ts:a", "src/ns.ts:b", "src/inner.ts:viaBarrel"]) {
    assert.ok(!names.some((n) => n.startsWith(used + ":")), `${used} is used`);
  }
});

test("unused dependencies skip tooling, scripts and CSS imports", async () => {
  const deps = (await deadCode()).unusedDeps.map((d) => d.name).sort();
  assert.deepEqual(deps, ["left-pad", "unused-tool"]);
});
