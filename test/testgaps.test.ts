// Test Gap Finder: coverage by imports and naming, indirect coverage, skipped files, risk order and test skeletons.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { testGaps } = await import("../server/tools/testgaps.ts");

const dirs: string[] = [];
after(async () => { for (const d of dirs) await fs.rm(d, { recursive: true, force: true }); });

async function makeRepo(files: Record<string, string>, opts: { git?: boolean; commits?: Record<string, number> } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-gaps-"));
  dirs.push(dir);
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  if (opts.git !== false) {
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "init");
    // Extra commits that touch chosen files, to create churn
    for (const [file, n] of Object.entries(opts.commits ?? {})) {
      for (let i = 0; i < n; i++) {
        await fs.appendFile(path.join(dir, file), `\n// change ${i}\n`);
        git("add", "-A");
        git("commit", "-qm", `touch ${file} ${i}`);
      }
    }
  }
  await openRepo(dir, { remember: false });
  return dir;
}

const fn = (name: string) => `export function ${name}() { return 1; }\n`;
const FIXTURE: Record<string, string> = {
  "package.json": JSON.stringify({ devDependencies: { vitest: "^3" } }),
  // hub: many dependents, no tests
  "src/hub.ts": fn("hub"),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`src/h${i}.ts`, `import { hub } from "./hub";\nexport const v${i} = hub();\n`])),
  // direct, by import
  "src/direct.ts": fn("direct"),
  "tests/direct.test.ts": `import { direct } from "../src/direct";\ndirect();\n`,
  // direct, by name only
  "src/named.ts": fn("named"),
  "tests/named.test.ts": `// no imports\n`,
  // chain: top (direct) → mid (hop 2) → deep (hop 3) → deeper (hop 4, too far)
  "src/top.ts": `import { mid } from "./mid";\nexport function top() { return mid(); }\n`,
  "src/mid.ts": `import { deep } from "./deep";\nexport function mid() { return deep(); }\n`,
  "src/deep.ts": `import { deeper } from "./deeper";\nexport function deep() { return deeper(); }\n`,
  "src/deeper.ts": fn("deeper"),
  "tests/top.test.ts": `import { top } from "../src/top";\ntop();\n`,
  // nothing reaches it
  "src/solo.ts": fn("solo"),
  // skipped
  "src/types.ts": `export interface A { x: number }\nexport type B = string;\n`,
  "src/barrel.ts": `export * from "./direct";\n`,
  "vite.config.ts": `export default { plugins: [] };\n`,
  // UI
  "src/ui/Button.tsx": `export function Button() { return null; }\n`,
  // python
  "app/lonely.py": "def lonely():\n    return 1\n",
  "app/other.py": "def other():\n    return 2\n",
  "tests/test_other.py": "# convention only\n",
  // go
  "go.mod": "module example.com/app\n\ngo 1.22\n",
  "pkg/calc/calc.go": "package calc\n\nfunc Add(a, b int) int { return a + b }\n",
  "pkg/calc/calc_test.go": "package calc\n",
  "pkg/solo/solo.go": "package solo\n\nfunc Run() int { return 1 }\nfunc helper() int { return 2 }\n",
  // rust
  "Cargo.toml": `[package]\nname = "x"\nversion = "0.1.0"\n`,
  "rs/inline.rs": "pub fn a() {}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {}\n}\n",
  "rs/plain.rs": "pub fn run_it() {}\n",
};

test("coverage: direct, by name, indirect within 3 hops, and untested", async () => {
  await makeRepo(FIXTURE, { commits: { "src/hub.ts": 4 } });
  const r = await testGaps("1y");
  const by = new Map(r.gaps.map((g) => [g.path, g]));
  const covered = ["src/direct.ts", "src/named.ts", "src/top.ts", "app/other.py", "pkg/calc/calc.go", "rs/inline.rs"];
  for (const p of covered) assert.ok(!by.has(p), `${p} is directly covered, so it isn't a gap`);

  for (const p of ["src/mid.ts", "src/deep.ts"]) assert.equal(by.get(p)?.coverage, "indirect", p);
  assert.deepEqual(by.get("src/mid.ts")!.testedBy, ["tests/top.test.ts"]);
  assert.equal(by.get("src/deeper.ts")?.coverage, "none", "4 hops away is too far to count");
  for (const p of ["src/hub.ts", "src/solo.ts", "src/h1.ts", "app/lonely.py", "pkg/solo/solo.go", "rs/plain.rs", "src/ui/Button.tsx"]) assert.equal(by.get(p)?.coverage, "none", p);

  const s = r.summary;
  assert.equal(s.direct + s.indirect + s.none, s.sourceFiles);
  assert.equal(s.indirect, 2);
  assert.equal(s.testFiles, 5);
  assert.equal(s.directPct + 0, Math.round((100 * s.direct) / s.sourceFiles));
  assert.deepEqual(r.frameworks.sort(), ["go test", "pytest", "vitest"]);
});

test("types-only, barrel and config files are skipped, not reported", async () => {
  await makeRepo(FIXTURE);
  const r = await testGaps("1y");
  for (const p of ["src/types.ts", "src/barrel.ts", "vite.config.ts"]) assert.ok(!r.gaps.some((g) => g.path === p), p);
  assert.equal(r.summary.skipped.typesOnly, 2);
  assert.equal(r.summary.skipped.config, 1);
});

test("risk: dependents and churn rank a hub above an isolated file", async () => {
  await makeRepo(FIXTURE, { commits: { "src/hub.ts": 4 } });
  const r = await testGaps("1y");
  const hub = r.gaps.find((g) => g.path === "src/hub.ts")!;
  const solo = r.gaps.find((g) => g.path === "src/solo.ts")!;
  assert.equal(hub.dependents, 5);
  assert.equal(hub.directDependents, 5);
  assert.ok(hub.commits >= 4);
  assert.ok(hub.score > solo.score);
  assert.equal(r.gaps[0].path, "src/hub.ts");
  assert.ok(hub.reasons.some((x) => /5 files depend on it/.test(x)));
  assert.ok(hub.reasons.some((x) => /no test reaches it/.test(x)));
  assert.ok(r.gaps.every((g, i) => i === 0 || r.gaps[i - 1].score >= g.score), "sorted by score");
  // Indirect coverage counts half
  const mid = r.gaps.find((g) => g.path === "src/mid.ts")!;
  assert.ok(mid.reasons.some((x) => /only reached through other modules/.test(x)));
  assert.equal(hub.level, hub.score >= 60 ? "high" : hub.score >= 30 ? "medium" : "low");
});

test("UI components are marked so the page can hide them", async () => {
  await makeRepo(FIXTURE);
  const r = await testGaps("1y");
  assert.equal(r.gaps.find((g) => g.path === "src/ui/Button.tsx")!.kind, "ui");
  assert.equal(r.gaps.find((g) => g.path === "src/hub.ts")!.kind, "code");
});

test("suggested test paths follow the repo's conventions", async () => {
  await makeRepo(FIXTURE);
  const r = await testGaps("1y");
  const sug = (p: string) => r.gaps.find((g) => g.path === p)!.suggestedTest;
  assert.equal(sug("src/hub.ts"), "tests/hub.test.ts");
  assert.equal(sug("src/ui/Button.tsx"), "tests/Button.test.tsx");
  assert.equal(sug("app/lonely.py"), "tests/test_lonely.py");
  assert.equal(sug("pkg/solo/solo.go"), "pkg/solo/solo_test.go");
  assert.equal(sug("rs/plain.rs"), "rs/plain.rs");
});

test("skeletons: framework-aware TODO tests that don't fail", async () => {
  await makeRepo(FIXTURE);
  const r = await testGaps("1y");
  const sk = (p: string) => r.gaps.find((g) => g.path === p)!.skeleton;
  assert.match(sk("src/hub.ts"), /import \{ describe, it \} from "vitest";/);
  assert.match(sk("src/hub.ts"), /import \{ hub \} from "\.\.\/src\/hub";/);
  assert.match(sk("src/hub.ts"), /it\.todo\("hub"\);/);
  assert.match(sk("app/lonely.py"), /import pytest\nfrom app\.lonely import lonely/);
  assert.match(sk("app/lonely.py"), /@pytest\.mark\.skip\(reason="TODO"\)\ndef test_lonely\(\):/);
  assert.match(sk("pkg/solo/solo.go"), /^package solo\n\nimport "testing"\n\nfunc TestRun\(t \*testing\.T\) \{\n\tt\.Skip\("TODO"\)/);
  assert.ok(!/TestHelper|helper/.test(sk("pkg/solo/solo.go")), "unexported Go names are not tested directly");
  assert.match(sk("rs/plain.rs"), /#\[cfg\(test\)\]\nmod tests \{[\s\S]*#\[ignore = "TODO"\][\s\S]*fn run_it\(\) \{\}/);
});

test("without a test framework in package.json the skeleton uses node:test (and keeps the extension)", async () => {
  await makeRepo({ "package.json": "{}", "src/a.ts": fn("a"), "src/b.ts": `import { a } from "./a";\nexport const b = a();\n`, "test/b.test.ts": `import { b } from "../src/b";\nb;\n` });
  const r = await testGaps("1y");
  const a = r.gaps.find((g) => g.path === "src/a.ts");
  assert.equal(a?.coverage, "indirect");
  assert.equal(r.gaps.length, 1);
  assert.match(a!.skeleton, /import \{ test \} from "node:test";/);
  assert.match(a!.skeleton, /from "\.\.\/src\/a\.ts";/);
  assert.match(a!.skeleton, /test\.todo\("a"\);/);
  assert.equal(a!.suggestedTest, "test/a.test.ts");
});

test("works without git (no churn) and without any tests (everything untested)", async () => {
  await makeRepo({ "src/core.ts": fn("core"), ...Object.fromEntries([1, 2, 3].map((i) => [`src/u${i}.ts`, `import { core } from "./core";\nexport const x${i} = core();\n`])) }, { git: false });
  const r = await testGaps("1y");
  assert.equal(r.hasGit, false);
  assert.equal(r.summary.testFiles, 0);
  assert.equal(r.summary.none, r.summary.sourceFiles);
  assert.equal(r.gaps[0].path, "src/core.ts", "the most-depended-on file comes first");
  assert.ok(r.gaps.every((g) => g.commits === 0));
  assert.ok(r.gaps[0].suggestedTest.endsWith("core.test.ts"));
});

test("co-located tests are suggested next to the file", async () => {
  await makeRepo({ "src/a.ts": fn("a"), "src/a.test.ts": `import { a } from "./a";\na();\n`, "src/b.ts": fn("b") });
  const r = await testGaps("1y");
  assert.equal(r.gaps.find((g) => g.path === "src/b.ts")!.suggestedTest, "src/b.test.ts");
});

test("a repository with nothing to test returns an empty result", async () => {
  await makeRepo({ "README.md": "# hi\n", "src/types.ts": "export type A = string;\n" });
  const r = await testGaps("1y");
  assert.equal(r.summary.sourceFiles, 0);
  assert.equal(r.summary.reachedPct, 0);
  assert.deepEqual(r.gaps, []);
});
