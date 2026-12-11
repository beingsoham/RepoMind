// Good First Files: places where a newcomer can make a safe first change.
// A good first file is small, covered by tests, depended on by few files, stable, and not in a cycle.
// Also lists TODO/FIXME notes, which are often ready-made small tasks.
import { getRepo, readText } from "../repo.ts";
import { dependencyGraph } from "./graph.ts";
import { isTestFile, conventionTests } from "./blast.ts";
import { hotspots } from "./hotspots.ts";
import { languageOf } from "./languages.ts";

export interface FirstFile { path: string; score: number; lines: number; dependents: number; tests: string[]; commits: number; todos: number; reasons: string[]; cautions: string[] }
export interface Todo { file: string; line: number; tag: string; text: string }

const DATA_LANGS = new Set(["Markdown", "reStructuredText", "TeX", "JSON", "YAML", "TOML", "XML", "INI", "HTML", "CSS", "SCSS", "Sass", "Less"]);
// Real task notes: "TODO: …" or "TODO(name): …", inside a comment.
const TODO = /\b(TODO|FIXME|HACK|XXX)(?:\([^)]*\))?:\s*([^\n]{0,140})/;

export async function goodFirstFiles() {
  const repo = getRepo();
  const graph = await dependencyGraph();
  const all = repo.files.map((f) => f.path);
  const hot = repo.isGit ? await hotspots("1y").catch(() => null) : null;
  const commits = new Map((hot?.files ?? []).map((f) => [f.path, f.commits]));
  const maxCommits = Math.max(1, ...commits.values());

  // Reverse edges for transitive dependents, and test files that import each file.
  const rev = new Map<string, string[]>();
  for (const e of graph.edges) if (e.kind === "import") rev.set(e.to, [...(rev.get(e.to) ?? []), e.from]);
  const dependents = (f: string) => {
    const seen = new Set<string>([f]); const q = [f];
    while (q.length) for (const d of rev.get(q.shift()!) ?? []) if (!seen.has(d)) { seen.add(d); q.push(d); }
    return [...seen].filter((x) => x !== f);
  };
  const inCycle = new Set(graph.cycles.flat());

  const todos: Todo[] = [];
  const out: FirstFile[] = [];
  for (const n of graph.nodes) {
    const p = n.id;
    const lang = languageOf(p);
    if (n.lang === "pkg" || !lang || DATA_LANGS.has(lang) || isTestFile(p) || /\.min\.[cm]?js$/.test(p) ||
      /(^|\/)(vendor|testdata|fixtures?|migrations|generated|\.github|\.[^/]+)\//.test(p)) continue;
    const text = await readText(p);
    if (!text) continue;
    const lines = text.split("\n");
    let fileTodos = 0;
    lines.forEach((l, i) => {
      const m = l.match(TODO);
      // Only in comments: //, #, /*, *, --
      if (m && /(\/\/|#|\/\*|^\s*\*|--)[^"'`]*\b(TODO|FIXME|HACK|XXX)\b/.test(l)) { fileTodos++; todos.push({ file: p, line: i + 1, tag: m[1], text: m[2].trim().replace(/\*\/\s*$/, "") }); }
    });
    if (lines.length < 12 || lines.length > 300) continue;

    const deps = dependents(p);
    const tests = [...new Set([...deps.filter(isTestFile), ...(rev.get(p) ?? []).filter(isTestFile), ...conventionTests(p, all)])];
    const nonTestDeps = deps.filter((d) => !isTestFile(d)).length;
    const c = commits.get(p) ?? 0;

    const reasons: string[] = [], cautions: string[] = [];
    let score = 0;
    // Size: 30–150 lines reads in one sitting.
    if (lines.length <= 150) { score += 25; reasons.push(`${lines.length} lines: reads in one sitting`); } else score += 10;
    if (tests.length) { score += 30; reasons.push(`covered by ${tests.length} test file${tests.length > 1 ? "s" : ""}`); } else cautions.push("no tests cover it: add one with your change");
    if (nonTestDeps === 0) { score += 20; reasons.push("nothing else depends on it"); }
    else if (nonTestDeps <= 3) { score += 15; reasons.push(`only ${nonTestDeps} file${nonTestDeps > 1 ? "s depend" : " depends"} on it`); }
    else if (nonTestDeps <= 10) score += 5;
    else cautions.push(`${nonTestDeps} files depend on it`);
    if (repo.isGit) {
      const churn = c / maxCommits;
      if (churn < 0.1) { score += 15; reasons.push("stable: rarely changes"); }
      else if (churn > 0.4) cautions.push("changes often: expect merge conflicts");
    }
    if (inCycle.has(p)) { score -= 15; cautions.push("part of an import cycle"); }
    if (fileTodos) { score += 10; reasons.push(`${fileTodos} TODO/FIXME note${fileTodos > 1 ? "s" : ""} to pick up`); }
    out.push({ path: p, score: Math.max(0, Math.min(100, score)), lines: lines.length, dependents: nonTestDeps, tests, commits: c, todos: fileTodos, reasons, cautions });
  }
  out.sort((a, b) => b.score - a.score || a.lines - b.lines);
  todos.sort((a, b) => ["FIXME", "TODO", "HACK", "XXX"].indexOf(a.tag) - ["FIXME", "TODO", "HACK", "XXX"].indexOf(b.tag) || a.file.localeCompare(b.file));
  return { files: out.slice(0, 30), todos: todos.slice(0, 300), totalTodos: todos.length, considered: out.length };
}
