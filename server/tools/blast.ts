// Blast Radius: what a change to one or more files can break, and which tests cover it.
// Built on the dependency graph (reverse edges) plus test-file naming conventions.
import path from "node:path";
import { getRepo, readText, run } from "../repo.ts";
import { dependencyGraph, dependentsOf, type Graph } from "./graph.ts";
import { coChangeFor } from "./cochange.ts";

const TEST_FILE = [
  /(^|\/)(__tests__|__test__|tests?|spec|e2e)\//,
  /\.(test|spec|e2e)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.(py|go)$/,
  /(^|\/)conftest\.py$/,
];
export const isTestFile = (p: string) => TEST_FILE.some((re) => re.test(p));

export type Risk = "low" | "medium" | "high";
export interface Affected { id: string; depth: number; isTest: boolean }
export interface BlastResult {
  files: string[];
  notInGraph: string[];
  affected: Affected[];
  tests: { id: string; reason: string }[];
  inlineTests: string[];
  risk: Risk;
  reasons: string[];
  testCommand: string | null;
  /** Files that historically change with these ones but aren't reached through imports. */
  coChanged: { id: string; with: string; confidence: number; shared: number }[];
}

const CO_CHANGE_MIN_CONFIDENCE = 50;

const testStem = (t: string) => path.posix.basename(t, path.posix.extname(t)).replace(/\.(test|spec|e2e)$/, "").replace(/^test_/, "").replace(/_test$/, "");

/** Fast lookup of the test files that cover a file by convention, even without an import edge (e.g. Go same-package tests). */
export function conventionIndex(allFiles: string[]): (file: string) => string[] {
  const byStem = new Map<string, string[]>();
  const goByDir = new Map<string, string[]>();
  for (const t of allFiles) {
    if (!isTestFile(t)) continue;
    const stem = testStem(t);
    byStem.set(stem, [...(byStem.get(stem) ?? []), t]);
    if (t.endsWith("_test.go")) {
      const d = path.posix.dirname(t);
      goByDir.set(d, [...(goByDir.get(d) ?? []), t]);
    }
  }
  return (file) => {
    const ext = path.posix.extname(file);
    if (ext === ".go") return goByDir.get(path.posix.dirname(file)) ?? []; // Go tests cover their whole package
    const stem = path.posix.basename(file, ext).replace(/\.(test|spec)$/, "");
    return (byStem.get(stem) ?? []).filter((t) => t !== file);
  };
}

/** Test files that cover `file` by convention. */
export function conventionTests(file: string, allFiles: string[]): string[] {
  return conventionIndex(allFiles)(file);
}

async function testCommand(tests: string[], hasInlineRustTests = false): Promise<string | null> {
  if (!tests.length && !hasInlineRustTests) return null;
  const repo = getRepo();
  const has = (p: string) => repo.files.some((f) => f.path === p);
  const js = tests.filter((t) => /\.[cm]?[jt]sx?$/.test(t));
  const py = tests.filter((t) => t.endsWith(".py"));
  const go = [...new Set(tests.filter((t) => t.endsWith("_test.go")).map((t) => `./${path.posix.dirname(t)}`))];
  const parts: string[] = [];
  if (js.length) {
    let pkg: any = {};
    try { pkg = JSON.parse((await readText("package.json")) ?? "{}"); } catch {}
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const runner = deps.vitest ? "npx vitest run" : deps.jest ? "npx jest" : deps["@playwright/test"] ? "npx playwright test"
      : deps.tsx ? "node --import tsx --test" : "node --test";
    parts.push(`${runner} ${js.join(" ")}`);
  }
  if (py.length) parts.push(`pytest ${py.join(" ")}`);
  if (go.length) parts.push(`go test ${go.join(" ")}`);
  if ((hasInlineRustTests || tests.some((t) => t.endsWith(".rs"))) && has("Cargo.toml")) parts.push("cargo test");
  return parts.join(" && ") || null;
}

export async function blastRadius(files: string[]): Promise<BlastResult> {
  const repo = getRepo();
  const graph: Graph = await dependencyGraph();
  const inGraph = new Set(graph.nodes.map((n) => n.id));
  const allFiles = repo.files.map((f) => f.path);

  const known = files.filter((f) => inGraph.has(f));
  const notInGraph = files.filter((f) => !inGraph.has(f));

  // Union of dependents, keeping the shortest distance to any changed file.
  const depth = new Map<string, number>();
  for (const f of known) {
    for (const d of dependentsOf(graph, f)) {
      if (files.includes(d.id)) continue;
      depth.set(d.id, Math.min(depth.get(d.id) ?? Infinity, d.depth));
    }
  }
  const affected: Affected[] = [...depth.entries()]
    .map(([id, d]) => ({ id, depth: d, isTest: isTestFile(id) }))
    .sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id));

  const tests = new Map<string, string>();
  for (const a of affected) if (a.isTest) tests.set(a.id, a.depth === 1 ? "imports a changed file" : `imports it indirectly (${a.depth} hops)`);
  for (const f of files) {
    if (isTestFile(f)) tests.set(f, "is itself a changed test");
    for (const t of conventionTests(f, allFiles)) if (!tests.has(t)) tests.set(t, `named after ${path.posix.basename(f)}`);
  }

  // Rust (and others) often keep tests inside the file: #[cfg(test)] / if __name__ == "__main__" doesn't count.
  const inlineTests: string[] = [];
  for (const f of files) {
    if (!f.endsWith(".rs")) continue;
    if (/#\[cfg\(test\)\]/.test((await readText(f)) ?? "")) inlineTests.push(f);
  }

  const direct = affected.filter((a) => a.depth === 1).length;
  const covered = tests.size > 0 || inlineTests.length > 0;
  const reasons: string[] = [];
  let risk: Risk = "low";
  if (affected.length >= 10) { risk = "high"; reasons.push(`${affected.length} files depend on this change`); }
  else if (affected.length >= 3) { risk = "medium"; reasons.push(`${affected.length} files depend on this change`); }
  else if (known.length === 0) reasons.push("imports can't be traced for this file type");
  else reasons.push(affected.length ? `only ${affected.length} file${affected.length > 1 ? "s" : ""} depend${affected.length > 1 ? "" : "s"} on it` : "nothing else imports it");
  if (!covered) {
    reasons.push("no tests cover it");
    if (risk === "medium") risk = "high";
    else if (risk === "low" && affected.length > 0) risk = "medium";
  } else {
    const n = tests.size + inlineTests.length;
    reasons.push(`${n} test file${n > 1 ? "s cover" : " covers"} it`);
  }
  const cycle = graph.cycles.find((c) => known.some((f) => c.includes(f)));
  if (cycle) reasons.push(`part of an import cycle of ${cycle.length} files`);

  const coChanged: BlastResult["coChanged"] = [];
  if (repo.isGit) {
    const listed = new Set([...files, ...affected.map((a) => a.id)]);
    const best = new Map<string, BlastResult["coChanged"][number]>();
    for (const f of files.slice(0, 50)) {
      const { partners } = await coChangeFor(f, "1y").catch(() => ({ partners: [] as Awaited<ReturnType<typeof coChangeFor>>["partners"] }));
      for (const p of partners) {
        if (listed.has(p.id) || p.confidence < CO_CHANGE_MIN_CONFIDENCE) continue;
        const prev = best.get(p.id);
        if (!prev || p.confidence > prev.confidence) best.set(p.id, { id: p.id, with: f, confidence: p.confidence, shared: p.shared });
      }
    }
    coChanged.push(...[...best.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 20));
    if (coChanged.length) {
      reasons.push(`${coChanged.length} other file${coChanged.length > 1 ? "s" : ""} usually change${coChanged.length > 1 ? "" : "s"} with it`);
      if (risk === "low") risk = "medium";
    }
  }

  return {
    files,
    notInGraph,
    coChanged,
    affected,
    tests: [...tests.entries()].map(([id, reason]) => ({ id, reason })).sort((a, b) => a.id.localeCompare(b.id)),
    inlineTests,
    risk,
    reasons,
    testCommand: await testCommand([...tests.keys()], inlineTests.length > 0),
  };
}

/** Files with uncommitted changes (staged, unstaged and untracked), via a fixed git command. */
export async function changedFiles(): Promise<string[]> {
  const repo = getRepo();
  if (!repo.isGit) return [];
  const { stdout } = await run("git", ["-C", repo.root, "status", "--porcelain=v1", "-z", "--untracked-files=all"], { maxBuffer: 16 * 1024 * 1024 });
  const out: string[] = [];
  const entries = stdout.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.length < 4) continue;
    const status = e.slice(0, 2);
    out.push(e.slice(3));
    if (status[0] === "R" || status[0] === "C") i++; // renames carry the old path as the next entry
  }
  const known = new Set(repo.files.map((f) => f.path));
  return [...new Set(out)].filter((p) => known.has(p)); // drop deleted files and ignored dirs
}
