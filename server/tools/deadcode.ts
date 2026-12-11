// Dead code: files unreachable from any entry point, JS/TS exports nobody imports, and
// package.json dependencies nothing references. Static and conservative: anything it can't
// prove is unused (dynamic imports, barrels, framework conventions) is treated as used.
// Deliberately not using knip: it loads the repo's config files, i.e. runs the repo's code.
import { LRU } from "../lru.ts";
import path from "node:path";
import { getRepo, readText } from "../repo.ts";
import { dependencyGraph, importResolver, stripComments, langOf } from "./graph.ts";
import { isTestFile } from "./blast.ts";

export interface UnusedFile { path: string; reason: "no-importers" | "dead-chain"; lines: number; importedBy: string[] }
export interface UnusedExport { file: string; name: string; line: number; kind: "value" | "type" }
export interface UnusedDep { name: string; section: "dependencies" | "devDependencies"; manifest: string }
export interface DeadCodeResult {
  entries: number;
  analysedFiles: number;
  unusedFiles: UnusedFile[];
  unusedExports: UnusedExport[];
  unusedDeps: UnusedDep[];
  notes: string[];
}

const JS_FILE = /\.(m|c)?[jt]sx?$|\.(vue|svelte)$/;
const TEST_DATA = /(^|\/)(testdata|test-data|__fixtures__|__snapshots__|__mocks__)\//;

// ---------- Entry points ----------

const ENTRY_PATTERNS: RegExp[] = [
  /(^|\/)[^/]+\.config\.[cm]?[jt]s$/,                         // vite/next/tailwind/eslint… configs
  /(^|\/)(jest|vitest|playwright)\.setup\.[jt]s$|(^|\/)setupTests\.[jt]sx?$/,
  /\.stories\.[jt]sx?$/,
  /(^|\/)app\/(.+\/)?(page|layout|route|loading|error|not-found|template|default|global-error)\.[jt]sx?$/, // Next app router
  /(^|\/)(middleware|instrumentation)\.[jt]s$/,
  /(^|\/)(scripts?|bin|public|static|e2e|cypress|fixtures?)\//,
  /(^|\/)(sw|service-worker)\.[jt]s$/,
  /(^|\/)(src\/)?(index|main|app|server|cli)\.[cm]?[jt]sx?$/,
  // Python
  /(^|\/)(__main__|__init__|manage|setup|conftest|wsgi|asgi)\.py$/,
  /(^|\/)migrations\//,
  // Rust
  /(^|\/)src\/(main|lib)\.rs$|(^|\/)build\.rs$|(^|\/)src\/bin\/|(^|\/)(tests|benches|examples)\/[^/]+\.rs$/,
];

/** Paths a package.json points at (main, bin, exports, scripts). */
function packageEntryTokens(pkg: any): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk([pkg.main, pkg.module, pkg.browser, pkg.types, pkg.typings, pkg.source, pkg.bin, pkg.exports]);
  for (const script of Object.values<string>(pkg.scripts ?? {})) {
    for (const m of String(script).matchAll(/[\w@./-]+\.(?:m|c)?[jt]sx?\b/g)) out.push(m[0]);
  }
  return out;
}

// Frameworks whose pages/ or routes/ folders are wired up by file name.
const FILE_ROUTING_DEPS = ["next", "nuxt", "astro", "@remix-run/react", "@sveltejs/kit", "@solidjs/start", "gatsby", "@tanstack/react-start", "expo-router"];
const FILE_ROUTE = /(^|\/)(pages|routes)\//;

async function findEntries(sources: string[], allFiles: Set<string>): Promise<Set<string>> {
  const repo = getRepo();
  const entries = new Set<string>();
  let fileRouting = false;
  for (const f of repo.files) {
    if (!f.path.endsWith("package.json")) continue;
    try {
      const pkg = JSON.parse((await readText(f.path)) ?? "{}");
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (FILE_ROUTING_DEPS.some((d) => d in deps)) fileRouting = true;
    } catch {}
  }
  const srcSet = new Set(sources);
  // Map "dist/x.js" style targets back to a source file with the same stem.
  const addTarget = (base: string, token: string) => {
    const p = path.posix.normalize(path.posix.join(base, token.replace(/^\.\//, ""))).replace(/^\.\//, "");
    const stem = p.replace(/\.(m|c)?[jt]sx?$|\.d\.ts$/, "");
    const candidates = [p, ...["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts"].map((e) => `${stem}.${e}`)];
    for (const c of candidates) if (srcSet.has(c)) entries.add(c);
    // main: dist/index.js → src/index.ts
    const fromDist = stem.replace(/(^|\/)(dist|build|lib|out)\//, "$1src/");
    for (const e of ["ts", "tsx", "js", "jsx", "mts"]) if (srcSet.has(`${fromDist}.${e}`)) entries.add(`${fromDist}.${e}`);
  };

  for (const s of sources) {
    if (isTestFile(s) || ENTRY_PATTERNS.some((re) => re.test(s)) || (fileRouting && FILE_ROUTE.test(s))) entries.add(s);
  }

  // Files loaded by path at build/run time: Rust include_str!/include_bytes!, JS new URL(…)/new Worker(…).
  for (const s of sources) {
    const text = (await readText(s)) ?? "";
    const dir = path.posix.dirname(s);
    const re = s.endsWith(".rs")
      ? /\binclude_(?:str|bytes)!\s*\(\s*"([^"]+)"/g
      : /\bnew\s+(?:URL|(?:Shared)?Worker)\s*\(\s*["']([^"']+)["']/g;
    for (const m of text.matchAll(re)) {
      const target = path.posix.normalize(path.posix.join(dir, m[1])).replace(/^\.\//, "");
      if (allFiles.has(target)) entries.add(target);
    }
  }

  for (const f of repo.files) {
    const base = path.posix.dirname(f.path);
    if (f.path.endsWith("package.json") && !f.path.includes("node_modules/")) {
      try { for (const t of packageEntryTokens(JSON.parse((await readText(f.path)) ?? "{}"))) addTarget(base, t); } catch {}
    } else if (/\.html?$/.test(f.path)) {
      const html = (await readText(f.path)) ?? "";
      for (const m of html.matchAll(/<script[^>]*\bsrc=["']([^"']+)["']/gi)) {
        const src = m[1];
        if (/^(https?:)?\/\//.test(src)) continue;
        addTarget(base, src.replace(/^\//, ""));
      }
    } else if (f.path.endsWith(".py") && srcSet.has(f.path)) {
      if (/if\s+__name__\s*==\s*["']__main__["']/.test((await readText(f.path)) ?? "")) entries.add(f.path);
    }
  }
  return entries;
}

// ---------- JS/TS exports and named imports ----------

interface ExportDecl { name: string; line: number; kind: "value" | "type" }
const lineAt = (src: string, i: number) => src.slice(0, i).split("\n").length;

function parseExports(src: string): { exports: ExportDecl[]; starFrom: string[]; reexports: { spec: string; names: string[] }[] } {
  const exports: ExportDecl[] = [];
  const starFrom: string[] = [];
  const reexports: { spec: string; names: string[] }[] = [];
  for (const m of src.matchAll(/^[ \t]*export\s+(default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|class|const|let|var|type|interface|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm)) {
    exports.push({ name: m[1] ? "default" : m[3], line: lineAt(src, m.index!), kind: m[2] === "type" || m[2] === "interface" ? "type" : "value" });
  }
  for (const m of src.matchAll(/^[ \t]*export\s+default\b(?!\s+(?:async\s+)?(?:function|class)\b)/gm)) exports.push({ name: "default", line: lineAt(src, m.index!), kind: "value" });
  for (const m of src.matchAll(/^[ \t]*export\s+(type\s+)?\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm)) {
    const names = m[2].split(",").map((x) => x.trim()).filter(Boolean);
    for (const n of names) {
      const isType = Boolean(m[1]) || /^type\s+/.test(n);
      exports.push({ name: n.split(/\s+as\s+/).pop()!.replace(/^type\s+/, ""), line: lineAt(src, m.index!), kind: isType ? "type" : "value" });
    }
    if (m[3]) reexports.push({ spec: m[3], names: names.map((n) => n.replace(/^type\s+/, "").split(/\s+as\s+/)[0]) });
  }
  for (const m of src.matchAll(/^[ \t]*export\s+\*\s+(?:as\s+[\w$]+\s+)?from\s*["']([^"']+)["']/gm)) starFrom.push(m[1]);
  return { exports, starFrom, reexports };
}

/** Names this file imports from each specifier; "*" means everything (namespace, dynamic, require). */
function parseNamedImports(src: string): { spec: string; names: string[] }[] {
  const out: { spec: string; names: string[] }[] = [];
  for (const m of src.matchAll(/^[ \t]*import\s+(?:type\s+)?([^;'"`]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const clause = m[1].trim();
    const names: string[] = [];
    if (/\*\s+as\s+/.test(clause)) names.push("*");
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) for (const n of braces[1].split(",")) { const name = n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]; if (name) names.push(name); }
    const def = clause.replace(/\{[^}]*\}/, "").replace(/\*\s+as\s+[\w$]+/, "").replace(/,/g, " ").trim();
    if (def && /^[A-Za-z_$][\w$]*$/.test(def)) names.push("default");
    out.push({ spec: m[2], names });
  }
  for (const m of src.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g)) out.push({ spec: m[1], names: ["*"] });
  return out;
}

// ---------- Unused dependencies ----------

// Packages used by tooling rather than imported by code.
const TOOLING_DEP = /^(@types\/|typescript$|tsx$|ts-node|eslint|@eslint\/|prettier|@biomejs\/|husky$|lint-staged$|vitest$|jest$|ts-jest$|@vitest\/|@playwright\/test$|playwright$|cypress$|nodemon$|concurrently$|npm-run-all|rimraf$|cross-env$|dotenv-cli$|tailwindcss$|postcss|autoprefixer$|@tailwindcss\/postcss$|sass$|less$|vite$|webpack|@babel\/|babel-|esbuild$|rollup$|turbo$|nx$|lerna$|semantic-release|@commitlint\/|commitlint|tslib$|patch-package$)/;

async function unusedDependencies(externalNames: Set<string>): Promise<UnusedDep[]> {
  const repo = getRepo();
  const out: UnusedDep[] = [];
  // Text that can reference a package without an import: CSS @import, HTML, scripts, configs.
  let extraText = "";
  for (const f of repo.files) {
    if (/\.(css|scss|sass|less|html?)$|(^|\/)(\.babelrc|\.eslintrc[^/]*|\.prettierrc[^/]*|tsconfig[^/]*\.json)$/.test(f.path) && f.size < 512_000) extraText += (await readText(f.path)) ?? "";
  }
  for (const f of repo.files) {
    if (!f.path.endsWith("package.json") || f.path.includes("node_modules/")) continue;
    let pkg: any;
    try { pkg = JSON.parse((await readText(f.path)) ?? "{}"); } catch { continue; }
    const scripts = Object.values<string>(pkg.scripts ?? {}).join(" ");
    for (const section of ["dependencies", "devDependencies"] as const) {
      for (const name of Object.keys(pkg[section] ?? {})) {
        if (externalNames.has(name) || TOOLING_DEP.test(name)) continue;
        const bare = name.replace(/^@[^/]+\//, "");
        if (scripts.includes(name) || new RegExp(`(^|[\\s/])${bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(scripts)) continue;
        if (extraText.includes(name)) continue;
        out.push({ name, section, manifest: f.path });
      }
    }
  }
  return out.sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));
}

// ---------- Main ----------

const cache = new LRU<string, DeadCodeResult>(8);

export async function deadCode(): Promise<DeadCodeResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const graph = await dependencyGraph();
  const notes: string[] = [];
  const sources: string[] = [];
  for (const n of graph.nodes) {
    if (n.lang === "pkg" || n.lang === "go" || TEST_DATA.test(n.id)) continue;
    const text = await readText(n.id);
    if (text === null || /\.min\.[cm]?js$/.test(n.id)) continue; // binary (e.g. MPEG-TS ".ts" samples) or minified bundles
    sources.push(n.id);
  }
  if (graph.nodes.some((n) => n.lang === "go")) notes.push("Go files are skipped: Go compiles whole packages, so single files are never unused on their own.");

  const entries = await findEntries(sources, new Set(repo.files.map((f) => f.path)));

  // Reachability from entries over imports and Rust `mod` declarations.
  const out = new Map<string, string[]>();
  const importers = new Map<string, string[]>();
  for (const e of graph.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    importers.set(e.to, [...(importers.get(e.to) ?? []), e.from]);
  }
  const reachable = new Set<string>(entries);
  const queue = [...entries];
  while (queue.length) for (const next of out.get(queue.shift()!) ?? []) if (!reachable.has(next)) { reachable.add(next); queue.push(next); }

  const unusedFiles: UnusedFile[] = [];
  for (const s of sources) {
    if (reachable.has(s)) continue;
    const by = importers.get(s) ?? [];
    const text = await readText(s);
    unusedFiles.push({ path: s, reason: by.length ? "dead-chain" : "no-importers", lines: text ? text.split("\n").length : 0, importedBy: by });
  }
  unusedFiles.sort((a, b) => Number(a.reason === "dead-chain") - Number(b.reason === "dead-chain") || b.lines - a.lines);

  // Unused exports: JS/TS files that are reachable, excluding entries (their exports are public API / framework hooks).
  const resolve = await importResolver();
  const used = new Map<string, Set<string>>();
  const markAll = (f: string) => used.set(f, new Set(["*"]));
  const mark = (f: string, n: string) => { const s = used.get(f) ?? new Set<string>(); s.add(n); used.set(f, s); };
  const exportsByFile = new Map<string, ExportDecl[]>();
  const jsFiles = sources.filter((s) => JS_FILE.test(s));
  for (const f of jsFiles) {
    const raw = await readText(f);
    if (!raw) continue;
    const src = stripComments(raw, langOf(f) ?? "js");
    const { exports, starFrom, reexports } = parseExports(src);
    exportsByFile.set(f, exports);
    for (const spec of starFrom) { const r = resolve(f, spec); if (r.kind === "file") markAll(r.to); }
    for (const re of reexports) { const r = resolve(f, re.spec); if (r.kind === "file") re.names.forEach((n) => mark(r.to, n)); }
    for (const imp of parseNamedImports(src)) {
      const r = resolve(f, imp.spec);
      if (r.kind !== "file") continue;
      if (imp.names.includes("*")) markAll(r.to);
      else imp.names.forEach((n) => mark(r.to, n));
    }
  }
  const unusedExports: UnusedExport[] = [];
  for (const [f, decls] of exportsByFile) {
    if (entries.has(f) || !reachable.has(f)) continue; // unreachable files are reported whole
    const u = used.get(f);
    if (u?.has("*")) continue;
    const seen = new Set<string>();
    for (const d of decls) {
      if (seen.has(d.name) || u?.has(d.name)) continue;
      seen.add(d.name);
      unusedExports.push({ file: f, name: d.name, line: d.line, kind: d.kind });
    }
  }
  unusedExports.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  const unusedDeps = await unusedDependencies(new Set(graph.external.map((e) => e.name)));
  if (!entries.size && sources.length) notes.push("No entry points were recognised, so every file looks unused. Results are unreliable for this repo.");

  const result: DeadCodeResult = { entries: entries.size, analysedFiles: sources.length, unusedFiles, unusedExports, unusedDeps, notes };
  cache.set(key, result);
  return result;
}
