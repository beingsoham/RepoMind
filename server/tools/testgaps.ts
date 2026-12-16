// Test Gap Finder: source files that are risky AND not covered by any test.
//
// "Covered" is decided from the import graph, not from running anything (RepoMind never runs repo code):
//   direct    a test file imports it, a test is named after it (foo.ts / foo.test.ts), Go same-package tests,
//             or a Rust file with an inline #[cfg(test)] module
//   indirect  a test only reaches it through other modules (within 3 import hops): weak coverage
//   none      nothing reaches it
// Risk = how many files depend on it, how often it changes (git) and how big it is. This is a proxy for line
// coverage, which needs a real test run: it tells you where to look first, not what a coverage tool would say.
import path from "node:path";
import { LRU } from "../lru.ts";
import { getRepo, readText } from "../repo.ts";
import { dependencyGraph, stripComments, type Lang } from "./graph.ts";
import { conventionIndex, isTestFile } from "./blast.ts";
import { history, type Window } from "./gitlog.ts";
import { allSymbols } from "./symbols.ts";

export type { Window };
export type Coverage = "direct" | "indirect" | "none";
export type Level = "high" | "medium" | "low";

export interface TestGap {
  path: string;
  lang: Lang;
  /** "ui" = components (.tsx, .jsx, .vue, .svelte): usually tested differently, so the page can hide them. */
  kind: "code" | "ui";
  coverage: Coverage;
  /** Tests that reach it (up to 5): importing it directly, or only through other modules. */
  testedBy: string[];
  dependents: number;
  directDependents: number;
  commits: number;
  lines: number;
  score: number;
  level: Level;
  reasons: string[];
  exports: string[];
  suggestedTest: string;
  /** A starting point for the test file: TODO tests, one per export. */
  skeleton: string;
}

export interface TestGapsResult {
  window: Window;
  hasGit: boolean;
  frameworks: string[];
  summary: {
    sourceFiles: number;
    testFiles: number;
    direct: number;
    indirect: number;
    none: number;
    /** Files a test imports or is named after, as a share of all source files. */
    directPct: number;
    /** Direct plus indirect. */
    reachedPct: number;
    skipped: { typesOnly: number; config: number };
  };
  gaps: TestGap[];
}

const INDIRECT_MAX_DEPTH = 3;
const MAX_GAPS = 300;
const UI_EXT = /\.(tsx|jsx|vue|svelte)$/;
const SKIP = /(^|\/)(node_modules|vendor|dist|build|coverage|\.next|__mocks__|__snapshots__|fixtures?|migrations?|generated|mocks?)\/|\.(config|conf|d|min|stories|story|mock)\.[cm]?[jt]sx?$|(^|\/)(vite|vitest|jest|webpack|rollup|tailwind|postcss|eslint|babel|next|nuxt|astro|svelte|playwright|cypress)\.config\.|(^|\/)(setup|jest\.setup|vitest\.setup)\.[cm]?[jt]s$|_pb2\.py$|\.pb\.go$/i;
const GENERIC_STEM = new Set(["index", "main", "mod", "lib", "utils", "util", "helpers", "types", "app", "init", "__init__"]);

const cache = new LRU<string, TestGapsResult>(8);

/** TypeScript files that only declare types or re-export have nothing to test. */
function hasRuntimeCode(text: string, lang: Lang): boolean {
  if (lang !== "js") return true;
  const src = stripComments(text, "js");
  return /\b(function|class|enum)\b|=>|\b(const|let|var)\s+[\w{[]/.test(src) || /^\s*(?:export\s+default|module\.exports|exports\.)/m.test(src);
}

async function jsFramework(): Promise<string | null> {
  let pkg: any = {};
  try { pkg = JSON.parse((await readText("package.json")) ?? "{}"); } catch { /* not JSON */ }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  return deps.vitest ? "vitest" : deps.jest ? "jest" : deps.mocha ? "mocha" : deps["@playwright/test"] ? "playwright" : null;
}

/** Where a new test for `file` should go, following what the repo already does. */
function layoutFor(allPaths: string[]) {
  const tests = allPaths.filter(isTestFile);
  const js = tests.filter((t) => /\.[cm]?[jt]sx?$/.test(t));
  const central = /^(tests?|__tests__|spec)\//;
  const centralJs = js.filter((t) => central.test(t));
  const centralDir = (() => {
    const counts = new Map<string, number>();
    for (const t of centralJs) counts.set(t.split("/")[0], (counts.get(t.split("/")[0]) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  })();
  const spec = js.filter((t) => /\.spec\./.test(t)).length;
  const dot = js.filter((t) => /\.test\./.test(t)).length;
  const py = tests.filter((t) => t.endsWith(".py"));
  const pyDir = py.find((t) => central.test(t))?.split("/")[0] ?? null;
  return { jsCentral: centralDir !== null && centralJs.length * 2 >= js.length, centralDir, jsSuffix: spec > dot ? "spec" : "test", pyDir };
}

function suggestPath(file: string, lang: Lang, layout: ReturnType<typeof layoutFor>): string {
  const dir = path.posix.dirname(file);
  const ext = path.posix.extname(file);
  let stem = path.posix.basename(file, ext);
  if (GENERIC_STEM.has(stem) && dir !== ".") stem = `${path.posix.basename(dir)}-${stem}`;
  switch (lang) {
    case "go": return `${dir === "." ? "" : `${dir}/`}${path.posix.basename(file, ".go")}_test.go`;
    case "rs": return file; // Rust keeps unit tests in the same file
    case "py": return layout.pyDir ? `${layout.pyDir}/test_${stem}.py` : `${dir === "." ? "" : `${dir}/`}test_${stem}.py`;
    default: {
      const e = ext === ".vue" || ext === ".svelte" ? ".ts" : ext;
      if (layout.jsCentral && layout.centralDir) return `${layout.centralDir}/${stem}.${layout.jsSuffix}${e}`;
      return `${dir === "." ? "" : `${dir}/`}${stem}.${layout.jsSuffix}${e}`;
    }
  }
}

const rel = (from: string, to: string, keepExt: boolean) => {
  let r = path.posix.relative(path.posix.dirname(from), to);
  if (!keepExt) r = r.replace(/\.(tsx?|jsx?|mjs|cjs|mts|cts)$/, "");
  return r.startsWith(".") ? r : `./${r}`;
};
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

function skeleton(file: string, lang: Lang, testPath: string, exports: string[], text: string, js: string | null): string {
  const names = exports.slice(0, 8);
  switch (lang) {
    case "go": {
      const pkg = /^package\s+(\w+)/m.exec(text)?.[1] ?? "main";
      const fns = names.filter((n) => /^[A-Z]/.test(n));
      return [`package ${pkg}`, "", `import "testing"`, "", ...(fns.length ? fns : ["Behaviour"]).flatMap((n) => [`func Test${n}(t *testing.T) {`, `\tt.Skip("TODO")`, "}", ""])].join("\n").trimEnd() + "\n";
    }
    case "rs":
      return ["#[cfg(test)]", "mod tests {", "    use super::*;", "", ...(names.length ? names : ["behaviour"]).flatMap((n) => ["    #[test]", `    #[ignore = "TODO"]`, `    fn ${snake(n)}() {}`, ""])].join("\n").trimEnd() + "\n}\n";
    case "py": {
      const mod = file.replace(/\.py$/, "").replace(/^src\//, "").replace(/\//g, ".").replace(/\.__init__$/, "");
      return ["import pytest", names.length ? `from ${mod} import ${names.join(", ")}` : `import ${mod}`, "", "", ...(names.length ? names : ["behaviour"]).flatMap((n) => [`@pytest.mark.skip(reason="TODO")`, `def test_${snake(n)}():`, "    ...", "", ""])].join("\n").trimEnd() + "\n";
    }
    default: {
      const nodeTest = js === null;
      const imp = names.length ? `import { ${names.join(", ")} } from "${rel(testPath, file, nodeTest)}";` : `import "${rel(testPath, file, nodeTest)}";`;
      const head = js === "vitest" ? [`import { describe, it } from "vitest";`] : js === "node:test" || js === null ? [`import { test } from "node:test";`] : [];
      const todo = (n: string) => (js === "vitest" || js === "jest" ? `it.todo(${JSON.stringify(n)});` : js === "mocha" ? `it(${JSON.stringify(n)});` : `test.todo(${JSON.stringify(n)});`);
      const items = (names.length ? names : ["behaviour"]).map(todo);
      const body = js === "vitest" ? [`describe(${JSON.stringify(path.posix.basename(file))}, () => {`, ...items.map((l) => `  ${l}`), "});"] : items;
      return [...head, imp, "", ...body].join("\n") + "\n";
    }
  }
}

export async function testGaps(window: Window = "1y"): Promise<TestGapsResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}@${window}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const graph = await dependencyGraph();
  const allPaths = repo.files.map((f) => f.path);
  const nodeLang = new Map<string, Lang>();
  for (const n of graph.nodes) if (n.lang !== "pkg") nodeLang.set(n.id, n.lang);

  const testFiles = allPaths.filter(isTestFile);
  const fwk = await jsFramework();
  const frameworks = new Set<string>();
  const testLangs = new Set(testFiles.map((t) => nodeLang.get(t) ?? (t.endsWith(".py") ? "py" : t.endsWith(".go") ? "go" : "js")));
  if (testLangs.has("js")) frameworks.add(fwk ?? "node:test");
  if (testLangs.has("py")) frameworks.add("pytest");
  if (testLangs.has("go")) frameworks.add("go test");

  // 1. Forward edges, to see what each test reaches.
  const fwd = new Map<string, string[]>();
  const rev = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.kind !== "import") continue;
    fwd.set(e.from, [...(fwd.get(e.from) ?? []), e.to]);
    rev.set(e.to, [...(rev.get(e.to) ?? []), e.from]);
  }
  const directBy = new Map<string, Set<string>>();
  const indirectBy = new Map<string, Set<string>>();
  for (const t of testFiles) {
    if (!fwd.has(t)) continue;
    const depth = new Map<string, number>([[t, 0]]);
    const queue = [t];
    while (queue.length) {
      const cur = queue.shift()!;
      const d = depth.get(cur)!;
      if (d >= INDIRECT_MAX_DEPTH) continue;
      for (const next of fwd.get(cur) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, d + 1);
        queue.push(next);
        const target = d === 0 ? directBy : indirectBy;
        (target.get(next) ?? target.set(next, new Set()).get(next)!).add(t);
      }
    }
  }

  // 2. Candidates: source files worth testing.
  const skipped = { typesOnly: 0, config: 0 };
  const byConvention = conventionIndex(allPaths);
  const layout = layoutFor(allPaths);
  const candidates: { path: string; lang: Lang; text: string }[] = [];
  const sourcePaths = [...nodeLang.keys()].filter((p) => !isTestFile(p));
  for (let i = 0; i < sourcePaths.length; i += 64) {
    await Promise.all(sourcePaths.slice(i, i + 64).map(async (p) => {
      if (SKIP.test(p)) { skipped.config++; return; }
      const text = await readText(p);
      if (text === null) return;
      const lang = nodeLang.get(p)!;
      if (!hasRuntimeCode(text, lang)) { skipped.typesOnly++; return; }
      candidates.push({ path: p, lang, text });
    }));
  }
  candidates.sort((a, b) => a.path.localeCompare(b.path));

  // 3. Churn from git (optional).
  const commits = new Map<string, number>();
  if (repo.isGit) {
    const want = new Set(candidates.map((c) => c.path));
    try {
      for (const c of (await history(window)).commits) for (const f of c.files) if (want.has(f.path)) commits.set(f.path, (commits.get(f.path) ?? 0) + 1);
    } catch { /* no history: scores use dependents and size only */ }
  }

  // 4. Exported names, for the skeleton.
  const exportsOf = new Map<string, string[]>();
  for (const s of await allSymbols()) {
    if (!s.exported || !["function", "class", "component", "constant"].includes(s.kind)) continue;
    const list = exportsOf.get(s.file) ?? [];
    if (list.length < 8 && !list.includes(s.name)) list.push(s.name);
    exportsOf.set(s.file, list);
  }

  const dependentsOf = (file: string) => {
    const seen = new Set<string>([file]);
    const queue = [file];
    let direct = 0;
    while (queue.length) {
      const cur = queue.shift()!;
      for (const d of rev.get(cur) ?? []) {
        if (seen.has(d)) continue;
        seen.add(d);
        if (!isTestFile(d)) { queue.push(d); if (cur === file) direct++; }
      }
    }
    return { all: [...seen].filter((s) => s !== file && !isTestFile(s)).length, direct };
  };

  const hasGit = repo.isGit && commits.size > 0;
  const gaps: TestGap[] = [];
  let direct = 0, indirect = 0, none = 0;
  for (const c of candidates) {
    const conv = byConvention(c.path);
    const inlineRust = c.lang === "rs" && /#\[cfg\(test\)\]/.test(c.text);
    const directTests = [...new Set([...(directBy.get(c.path) ?? []), ...conv])];
    let coverage: Coverage = "none";
    if (directTests.length || inlineRust) coverage = "direct";
    else if (indirectBy.has(c.path)) coverage = "indirect";
    if (coverage === "direct") { direct++; continue; }
    if (coverage === "indirect") indirect++; else none++;

    const dep = dependentsOf(c.path);
    const n = commits.get(c.path) ?? 0;
    const lines = c.text.split("\n").length;
    const dNorm = Math.min(dep.all, 15) / 15;
    const cNorm = Math.min(n, 12) / 12;
    const sNorm = Math.min(Math.log1p(lines) / Math.log1p(800), 1);
    const raw = hasGit ? 0.45 * dNorm + 0.35 * cNorm + 0.2 * sNorm : 0.65 * dNorm + 0.35 * sNorm;
    const score = Math.round(100 * raw * (coverage === "indirect" ? 0.5 : 1));
    const level: Level = score >= 60 ? "high" : score >= 30 ? "medium" : "low";

    const reasons: string[] = [];
    if (dep.all > 0) reasons.push(`${dep.all} file${dep.all === 1 ? "" : "s"} depend${dep.all === 1 ? "s" : ""} on it${dep.direct && dep.direct !== dep.all ? ` (${dep.direct} directly)` : ""}`);
    else reasons.push("nothing else imports it");
    if (hasGit) reasons.push(n ? `changed ${n} time${n === 1 ? "" : "s"} in ${window === "all" ? "the history" : window === "90d" ? "90 days" : "the last year"}` : "not changed in this period");
    reasons.push(`${lines.toLocaleString("en-US")} lines`);
    const via = [...(indirectBy.get(c.path) ?? [])];
    reasons.push(coverage === "indirect" ? `only reached through other modules by ${via.length} test${via.length === 1 ? "" : "s"}; none targets it` : "no test reaches it");

    const exports = exportsOf.get(c.path) ?? [];
    const suggestedTest = suggestPath(c.path, c.lang, layout);
    gaps.push({
      path: c.path, lang: c.lang, kind: UI_EXT.test(c.path) ? "ui" : "code", coverage, testedBy: via.slice(0, 5),
      dependents: dep.all, directDependents: dep.direct, commits: n, lines, score, level, reasons, exports, suggestedTest,
      skeleton: skeleton(c.path, c.lang, suggestedTest, exports, c.text, fwk ?? (c.lang === "js" ? null : fwk)),
    });
  }
  gaps.sort((a, b) => b.score - a.score || b.dependents - a.dependents || a.path.localeCompare(b.path));

  const total = candidates.length;
  const pct = (x: number) => (total ? Math.round((100 * x) / total) : 0);
  const result: TestGapsResult = {
    window, hasGit, frameworks: [...frameworks],
    summary: { sourceFiles: total, testFiles: testFiles.length, direct, indirect, none, directPct: pct(direct), reachedPct: pct(direct + indirect), skipped },
    gaps: gaps.slice(0, MAX_GAPS),
  };
  cache.set(key, result);
  return result;
}
