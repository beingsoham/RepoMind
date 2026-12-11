// Dependency graph: parse imports per language, resolve them to files in the repo,
// then find cycles, hubs and unresolved imports. Deterministic, no AI.
// Parsing is regex-based for now (comments are stripped first); Tree-sitter can replace it later.
import path from "node:path";
import { getRepo, readText, type Repo } from "../repo.ts";

export type Lang = "js" | "py" | "go" | "rs";
export interface GraphNode { id: string; lang: Lang | "pkg"; imports: number; importedBy: number }
/** "declares" = Rust `mod x;` (structure, not a dependency); excluded from cycles and counts. */
export interface GraphEdge { from: string; to: string; line: number; kind: "import" | "declares" }
export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  external: { name: string; count: number }[];
  unresolved: { file: string; line: number; spec: string }[];
  cycles: string[][];
  stats: { files: number; edges: number; external: number; cycles: number; unresolved: number };
}

const JS_EXT = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte"];
const LANG_OF: Record<string, Lang> = Object.fromEntries([
  ...JS_EXT.map((e) => [e, "js"]), ["py", "py"], ["go", "go"], ["rs", "rs"],
]);

const langOf = (p: string): Lang | undefined => LANG_OF[p.slice(p.lastIndexOf(".") + 1).toLowerCase()];

/** Blank out comments but keep line numbers stable. Strings are left intact (we need import paths). */
function stripComments(src: string, lang: Lang): string {
  const keepNewlines = (m: string) => m.replace(/[^\n]/g, " ");
  if (lang === "py") return src.replace(/#[^\n]*/g, keepNewlines);
  return src.replace(/\/\*[\s\S]*?\*\//g, keepNewlines).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, pre) => pre + keepNewlines(m.slice(pre.length)));
}

const lineAt = (src: string, index: number) => src.slice(0, index).split("\n").length;

interface RawImport { spec: string; line: number }

function parseImports(src: string, lang: Lang): RawImport[] {
  const out: RawImport[] = [];
  const add = (spec: string, index: number) => out.push({ spec, line: lineAt(src, index) });
  if (lang === "js") {
    // Static import/export statements start a line; this skips look-alikes inside strings and templates.
    for (const m of src.matchAll(/^[ \t]*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"'\n]+)["']/gm)) add(m[1], m.index!);
    for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*["']([^"'\n]+)["']\s*\)/g)) add(m[1], m.index!);
  } else if (lang === "py") {
    for (const m of src.matchAll(/^[ \t]*from\s+(\.*[\w.]*)\s+import\s+([^\n#]+)/gm)) {
      // `from . import a, b` imports submodules a and b
      if (/^\.+$/.test(m[1])) for (const name of m[2].replace(/[()]/g, "").split(",")) add(m[1] + name.trim().split(/\s+/)[0], m.index!);
      else add(m[1], m.index!);
    }
    for (const m of src.matchAll(/^[ \t]*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm)) for (const s of m[1].split(",")) add(s.trim(), m.index!);
  } else if (lang === "go") {
    for (const m of src.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
      for (const q of m[1].matchAll(/"([^"]+)"/g)) add(q[1], m.index! + q.index!);
    }
    for (const m of src.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g)) add(m[1], m.index!);
  } else if (lang === "rs") {
    for (const m of src.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) add(`mod:${m[1]}`, m.index!);
    for (const m of src.matchAll(/^([ \t]*)(?:pub(?:\([^)]*\))?\s+)?use\s+((?:crate|super|self)(?:::\w+)*)/gm)) {
      // Indented `use super::…` almost always sits inside an inline `mod tests { … }`, where super = this file.
      const spec = m[1].length && m[2].startsWith("super") ? m[2].replace(/^super/, "self") : m[2];
      add(spec, m.index!);
    }
  }
  return out;
}

// ---------- Resolution ----------

interface Ctx {
  files: Set<string>;
  dirs: Set<string>;
  tsPaths: { prefix: string; targets: string[] }[];
  goModule?: string;
  pyRoots: string[];
}

async function buildContext(repo: Repo): Promise<Ctx> {
  const files = new Set(repo.files.map((f) => f.path));
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }

  // tsconfig/jsconfig "paths" aliases, e.g. "@/*": ["src/*"]
  const tsPaths: Ctx["tsPaths"] = [];
  for (const cfg of ["tsconfig.json", "jsconfig.json", "tsconfig.app.json", "tsconfig.base.json"]) {
    if (!files.has(cfg)) continue;
    try {
      const text = ((await readText(cfg)) ?? "").replace(/\/\*[\s\S]*?\*\/|(^|[^:"])\/\/[^\n]*/g, "$1").replace(/,\s*([}\]])/g, "$1");
      const opts = JSON.parse(text).compilerOptions ?? {};
      const base = opts.baseUrl ? path.posix.normalize(opts.baseUrl) : ".";
      for (const [alias, targets] of Object.entries<string[]>(opts.paths ?? {})) {
        tsPaths.push({ prefix: alias.replace(/\*$/, ""), targets: targets.map((t) => path.posix.join(base, t.replace(/\*$/, ""))) });
      }
    } catch { /* unparsable tsconfig: skip aliases */ }
  }
  // Common convention when no aliases are declared.
  if (!tsPaths.some((p) => p.prefix === "@/") && dirs.has("src")) tsPaths.push({ prefix: "@/", targets: ["src/"] });
  if (!tsPaths.some((p) => p.prefix === "~/") && dirs.has("src")) tsPaths.push({ prefix: "~/", targets: ["src/"] });

  const goMod = files.has("go.mod") ? (await readText("go.mod"))?.match(/^module\s+(\S+)/m)?.[1] : undefined;
  const pyRoots = ["", ...["src", "lib", "app"].filter((d) => dirs.has(d))];
  return { files, dirs, tsPaths, goModule: goMod, pyRoots };
}

function resolveJsPath(ctx: Ctx, base: string): string | null {
  const clean = path.posix.normalize(base).replace(/^\.\//, "");
  if (ctx.files.has(clean)) return clean;
  // TS projects import "./x.js" that is really "./x.ts"
  const noExt = clean.replace(/\.(m|c)?jsx?$/, "");
  for (const e of JS_EXT) if (ctx.files.has(`${noExt}.${e}`)) return `${noExt}.${e}`;
  for (const e of JS_EXT) if (ctx.files.has(`${clean}/index.${e}`)) return `${clean}/index.${e}`;
  return null;
}

type Resolution = { kind: "file"; to: string } | { kind: "external"; name: string } | { kind: "unresolved" };

function resolve(ctx: Ctx, from: string, spec: string, lang: Lang): Resolution {
  const dir = path.posix.dirname(from);

  if (lang === "js") {
    if (spec.startsWith(".")) {
      const hit = resolveJsPath(ctx, path.posix.join(dir, spec));
      return hit ? { kind: "file", to: hit } : { kind: "unresolved" };
    }
    if (spec.startsWith("/")) {
      const hit = resolveJsPath(ctx, spec.slice(1));
      return hit ? { kind: "file", to: hit } : { kind: "unresolved" };
    }
    for (const alias of ctx.tsPaths) {
      if (!spec.startsWith(alias.prefix)) continue;
      for (const t of alias.targets) {
        const hit = resolveJsPath(ctx, t + spec.slice(alias.prefix.length));
        if (hit) return { kind: "file", to: hit };
      }
    }
    if (/^(node|bun|deno):/.test(spec)) return { kind: "external", name: spec.split("/")[0] };
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    return { kind: "external", name };
  }

  if (lang === "py") {
    const dots = spec.match(/^\.*/)![0].length;
    const rest = spec.slice(dots).split(".").filter(Boolean).join("/");
    const bases = dots
      ? [path.posix.join(dir, ...Array(dots - 1).fill(".."))]
      : ctx.pyRoots;
    for (const b of bases) {
      const p = path.posix.normalize(path.posix.join(b || ".", rest)).replace(/^\.\//, "");
      for (const cand of [`${p}.py`, `${p}/__init__.py`]) if (ctx.files.has(cand)) return { kind: "file", to: cand };
      // `from pkg.mod import name` where name is not a module: fall back to the parent module
      const parent = p.replace(/\/[^/]+$/, "");
      if (!dots && parent !== p && ctx.files.has(`${parent}.py`)) return { kind: "file", to: `${parent}.py` };
    }
    return dots ? { kind: "unresolved" } : { kind: "external", name: spec.split(".")[0] };
  }

  if (lang === "go") {
    if (ctx.goModule && (spec === ctx.goModule || spec.startsWith(ctx.goModule + "/"))) {
      const pkgDir = spec.slice(ctx.goModule.length + 1);
      return ctx.dirs.has(pkgDir) || pkgDir === "" ? { kind: "file", to: `${pkgDir || "."}/` } : { kind: "unresolved" };
    }
    return { kind: "external", name: spec.includes(".") ? spec.split("/").slice(0, 3).join("/") : spec };
  }

  // Rust
  if (spec.startsWith("mod:")) {
    const name = spec.slice(4);
    const base = /(^|\/)(main|lib|mod)\.rs$/.test(from) ? dir : path.posix.join(dir, path.posix.basename(from, ".rs"));
    for (const cand of [`${base}/${name}.rs`, `${base}/${name}/mod.rs`].map((c) => c.replace(/^\.\//, ""))) {
      if (ctx.files.has(cand)) return { kind: "file", to: cand };
    }
    return { kind: "unresolved" };
  }
  return resolveRustPath(ctx, from, spec);
}

/** src/a/b.rs → ["a","b"]; src/a/mod.rs → ["a"]; src/main.rs → [] (crate root). */
function rustModulePath(file: string): { crateRoot: string; mod: string[] } | null {
  const i = file.lastIndexOf("src/");
  if (i < 0) return null;
  const crateRoot = file.slice(0, i + 4);
  const rel = file.slice(i + 4).replace(/\.rs$/, "").split("/");
  if (rel[rel.length - 1] === "mod" || (rel.length === 1 && /^(main|lib)$/.test(rel[0]))) rel.pop();
  if (rel[0] === "bin") return { crateRoot, mod: [] }; // src/bin/*.rs are their own crates
  return { crateRoot, mod: rel };
}

function rustModuleFile(ctx: Ctx, crateRoot: string, mod: string[]): string | null {
  if (mod.length === 0) {
    for (const root of ["main.rs", "lib.rs"]) if (ctx.files.has(crateRoot + root)) return crateRoot + root;
    return null;
  }
  const base = crateRoot + mod.join("/");
  if (ctx.files.has(`${base}.rs`)) return `${base}.rs`;
  if (ctx.files.has(`${base}/mod.rs`)) return `${base}/mod.rs`;
  return null;
}

function resolveRustPath(ctx: Ctx, from: string, spec: string): Resolution {
  const here = rustModulePath(from);
  if (!here) return { kind: "unresolved" };
  const parts = spec.split("::");
  let mod: string[];
  if (parts[0] === "crate") mod = [];
  else if (parts[0] === "self") mod = [...here.mod];
  else mod = here.mod.slice(0, -1); // super
  let i = 1;
  while (parts[i] === "super") { mod = mod.slice(0, -1); i++; }
  // Descend as far as module files exist; whatever is left is an item inside that module.
  let best = rustModuleFile(ctx, here.crateRoot, mod);
  for (; i < parts.length; i++) {
    const next = rustModuleFile(ctx, here.crateRoot, [...mod, parts[i]]);
    if (!next) break;
    mod = [...mod, parts[i]];
    best = next;
  }
  return best ? { kind: "file", to: best } : { kind: "unresolved" };
}

// ---------- Cycles (Tarjan's strongly connected components) ----------

function findCycles(ids: string[], adj: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];

  // Iterative to avoid stack overflow on large repos.
  for (const start of ids) {
    if (idx.has(start)) continue;
    const work: { v: string; it: Iterator<string> }[] = [];
    const visit = (v: string) => {
      idx.set(v, index); low.set(v, index); index++;
      stack.push(v); onStack.add(v);
      work.push({ v, it: (adj.get(v) ?? new Set<string>()).values() });
    };
    visit(start);
    while (work.length) {
      const top = work[work.length - 1];
      const next = top.it.next();
      if (!next.done) {
        const w = next.value;
        if (!idx.has(w)) visit(w);
        else if (onStack.has(w)) low.set(top.v, Math.min(low.get(top.v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) low.set(work[work.length - 1].v, Math.min(low.get(work[work.length - 1].v)!, low.get(top.v)!));
      if (low.get(top.v) === idx.get(top.v)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== top.v);
        if (comp.length > 1 || adj.get(top.v)?.has(top.v)) out.push(comp.sort());
      }
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

// ---------- Build + cache ----------

const VALID_PACKAGE = /^(@[\w.-]+\/)?[\w.-]+(:[\w./-]+)?$|^[\w.-]+(\/[\w.-]+){0,2}$/;

/** Bundled/minified files contain fake "imports" inside string literals; skip them. */
function isMinified(p: string, text: string) {
  if (/\.min\.(js|mjs|cjs)$|(^|\/)(dist|build|vendor|public\/assets)\//.test(p)) return true;
  const lines = text.split("\n", 50);
  const long = lines.filter((l) => l.length > 500).length;
  return long > 0 && long / lines.length > 0.2;
}

const cache = new Map<string, Graph>();

export async function dependencyGraph(): Promise<Graph> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const ctx = await buildContext(repo);
  const sources = repo.files.filter((f) => langOf(f.path) && f.size <= 512_000 && !/\.d\.ts$/.test(f.path));
  const edges: GraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const external = new Map<string, number>();
  const unresolved: Graph["unresolved"] = [];

  for (let i = 0; i < sources.length; i += 64) {
    await Promise.all(sources.slice(i, i + 64).map(async (f) => {
      const lang = langOf(f.path)!;
      const text = await readText(f.path);
      if (!text || isMinified(f.path, text)) return;
      for (const imp of parseImports(stripComments(text, lang), lang)) {
        const r = resolve(ctx, f.path, imp.spec, lang);
        if (r.kind === "file") {
          if (r.to === f.path) continue;
          const k = `${f.path}\0${r.to}`;
          if (!edgeKeys.has(k)) {
            edgeKeys.add(k);
            edges.push({ from: f.path, to: r.to, line: imp.line, kind: imp.spec.startsWith("mod:") ? "declares" : "import" });
          }
        } else if (r.kind === "external") {
          if (!VALID_PACKAGE.test(r.name)) continue;
          external.set(r.name, (external.get(r.name) ?? 0) + 1);
        } else if (unresolved.length < 500) {
          unresolved.push({ file: f.path, line: imp.line, spec: imp.spec.replace(/^mod:/, "mod ") });
        }
      }
    }));
  }

  const nodes = new Map<string, GraphNode>();
  const node = (id: string) => {
    let n = nodes.get(id);
    if (!n) { n = { id, lang: id.endsWith("/") ? "pkg" : langOf(id) ?? "js", imports: 0, importedBy: 0 }; nodes.set(id, n); }
    return n;
  };
  for (const f of sources) node(f.path);
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    node(e.from); node(e.to);
    if (e.kind === "declares") continue;
    node(e.from).imports++;
    node(e.to).importedBy++;
    if (!adj.has(e.from)) adj.set(e.from, new Set());
    adj.get(e.from)!.add(e.to);
  }
  // Go: a package node depends on whatever its files import.
  for (const e of edges) {
    if (e.kind === "declares" || !e.from.endsWith(".go")) continue;
    const pkg = `${path.posix.dirname(e.from)}/`.replace(/^\.\/$/, "./");
    if (pkg !== e.to) {
      if (!adj.has(pkg)) adj.set(pkg, new Set());
      adj.get(pkg)!.add(e.to);
    }
  }

  const cycles = findCycles([...adj.keys()], adj);
  const graph: Graph = {
    nodes: [...nodes.values()].sort((a, b) => b.importedBy - a.importedBy || a.id.localeCompare(b.id)),
    edges,
    external: [...external.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    unresolved,
    cycles,
    stats: { files: nodes.size, edges: edges.length, external: external.size, cycles: cycles.length, unresolved: unresolved.length },
  };
  cache.clear(); // keep only the current repo's graph in memory
  cache.set(key, graph);
  return graph;
}

/** Everything that depends on `file`, directly or transitively (for Blast Radius). */
export function dependentsOf(graph: Graph, file: string) {
  const rev = new Map<string, string[]>();
  for (const e of graph.edges) if (e.kind === "import") rev.set(e.to, [...(rev.get(e.to) ?? []), e.from]);
  const depth = new Map<string, number>([[file, 0]]);
  const queue = [file];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const d of rev.get(cur) ?? []) if (!depth.has(d)) { depth.set(d, depth.get(cur)! + 1); queue.push(d); }
  }
  depth.delete(file);
  return [...depth.entries()].map(([id, d]) => ({ id, depth: d })).sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id));
}

export const __test = { parseImports, stripComments, findCycles };

// ---------- Shared resolver for other tools (Dead Code, …) ----------

let resolverCache: { key: string; ctx: Ctx } | null = null;

/** Resolve an import specifier written in `from` the same way the dependency graph does. */
export async function importResolver() {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  if (resolverCache?.key !== key) resolverCache = { key, ctx: await buildContext(repo) };
  const ctx = resolverCache.ctx;
  return (from: string, spec: string): Resolution => {
    const lang = langOf(from);
    return lang ? resolve(ctx, from, spec, lang) : { kind: "unresolved" };
  };
}

export { stripComments, langOf };
export type { Resolution };
