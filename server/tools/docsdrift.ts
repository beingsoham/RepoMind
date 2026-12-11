// Docs Drift Check: things the docs mention that the code no longer has.
// Checks npm scripts, make targets, environment variables, file paths and API routes mentioned in
// Markdown docs against the repository. Every finding points at the doc line.
import path from "node:path";
import { getRepo, readText } from "../repo.ts";
import { envMap } from "./env.ts";
import { apiRoutes } from "./routes.ts";
import { isTestFile } from "./blast.ts";
import { languageOf } from "./languages.ts";

export type DriftKind = "script" | "make-target" | "env-var" | "file" | "route";
export interface Drift { doc: string; line: number; kind: DriftKind; mention: string; detail: string }

const DOC = /(^|\/)(readme|contributing|setup|install|development|developing|getting[-_]started|usage|deploy(ment)?|architecture|api)[^/]*\.mdx?$|(^|\/)docs?\/.+\.mdx?$/i;
const SKIP_DOC = /(^|\/)(changelog|history|license|code_of_conduct|security)[^/]*\.md$|(^|\/)(node_modules|vendor|\.github)\//i;
const ENV_WORDS = /\b(env|environment|\.env|export|variable|config|set\s)/i;

const normRoute = (p: string) => p.replace(/\/+$/, "").replace(/:(\w+)|\{(\w+)\}|<(?:\w+:)?(\w+)>|\[(\w+)\]/g, ":p").toLowerCase() || "/";

export async function docsDrift() {
  const repo = getRepo();
  const all = new Set(repo.files.map((f) => f.path));
  const dirs = new Set<string>();
  for (const f of all) { const parts = f.split("/"); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/")); }
  const docs = repo.files.map((f) => f.path).filter((p) => DOC.test(p) && !SKIP_DOC.test(p));

  // What actually exists.
  const scripts = new Map<string, Set<string>>(); // package.json dir → scripts
  for (const f of all) if (f.endsWith("package.json") && !f.includes("node_modules/")) {
    try { scripts.set(path.posix.dirname(f), new Set(Object.keys(JSON.parse((await readText(f)) ?? "{}").scripts ?? {}))); } catch {}
  }
  const makefile = [...all].find((f) => /^(GNU)?[Mm]akefile$/.test(f));
  const makeTargets = new Set([...(((makefile && (await readText(makefile))) ?? "").matchAll(/^([A-Za-z0-9_./-]+)\s*:(?!=)/gm))].map((m) => m[1]));
  const env = await envMap();
  const readVars = new Set(env.variables.map((v) => v.name));
  const exampleVars = new Set<string>();
  for (const ex of env.exampleFiles) for (const m of ((await readText(ex)) ?? "").matchAll(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/gm)) exampleVars.add(m[1]);
  const routes = await apiRoutes().catch(() => null);
  const routeKeys = new Set((routes?.routes ?? []).map((r) => normRoute(r.path)));
  const wildcards = [...routeKeys].filter((k) => k.endsWith("/*")).map((k) => k.slice(0, -1));
  const routePrefixes = new Set([...routeKeys].map((k) => k.split("/")[1]).filter((x) => x && x !== ":p"));
  const envCandidates: Drift[] = [];

  const drift: Drift[] = [];
  const mentionedVars = new Set<string>();
  for (const doc of docs) {
    const text = await readText(doc);
    if (!text) continue;
    const docDir = path.posix.dirname(doc);
    const pkgScripts = scripts.get(docDir) ?? scripts.get(".") ?? scripts.get("");
    let inFence = false;
    text.split("\n").forEach((line, i) => {
      const n = i + 1;
      if (/^\s*```/.test(line)) { inFence = !inFence; }
      // npm / pnpm / yarn / bun scripts
      if (pkgScripts) {
        for (const m of line.matchAll(/\b(?:npm\s+run|pnpm(?:\s+run)?|yarn(?:\s+run)?|bun\s+run)\s+([\w:.-]+)/g)) {
          const s = m[1];
          if (["install", "add", "remove", "dlx", "exec", "create", "init", "global", "why", "test", "start"].includes(s) && !/run\s/.test(m[0])) continue;
          if (!pkgScripts.has(s)) drift.push({ doc, line: n, kind: "script", mention: m[0], detail: `package.json has no "${s}" script${pkgScripts.size ? ` (has: ${[...pkgScripts].slice(0, 6).join(", ")})` : ""}` });
        }
      }
      // make targets
      if (makefile) for (const m of line.matchAll(/\bmake\s+([A-Za-z0-9_./-]+)/g)) {
        if (!makeTargets.has(m[1]) && !/^-/.test(m[1])) drift.push({ doc, line: n, kind: "make-target", mention: m[0], detail: `${makefile} has no "${m[1]}" target` });
      }
      // env vars: UPPER_SNAKE in backticks or in KEY= form, on lines that talk about configuration
      for (const m of line.matchAll(/`([A-Z][A-Z0-9]*_[A-Z0-9_]+)`|^\s*(?:export\s+)?([A-Z][A-Z0-9]*_[A-Z0-9_]+)=/g)) {
        const name = m[1] ?? m[2];
        mentionedVars.add(name);
        if ((inFence || ENV_WORDS.test(line) || m[2]) && !readVars.has(name) && !exampleVars.has(name)) {
          envCandidates.push({ doc, line: n, kind: "env-var", mention: name, detail: "the code never reads this variable, and the name appears nowhere in the code" });
        }
      }
      // relative file paths in links and backticks
      for (const m of line.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)|`((?:\.{1,2}\/)?[\w.-]+\/[\w./-]*[\w/])`/g)) {
        const target = (m[1] ?? m[2]).replace(/^<|>$/g, "");
        if (/^(https?:|mailto:|tel:|\/|~|#|\$|\{|<)/.test(target) || /[*?{}<>]|\s/.test(target) || /^\w+@/.test(target)) continue;
        if (!m[1] && !/\.\w{1,6}$|\/$/.test(target)) continue; // backticked words that aren't clearly paths
        const clean = target.replace(/\/$/, "");
        // Backticked paths are often outside the repo (build output, release archives, other machines):
        // only check them when their folder exists here, so a moved or renamed file is still caught.
        if (!m[1]) {
          const folder = path.posix.dirname(path.posix.normalize(clean));
          if (folder === "." || !(dirs.has(folder) || dirs.has(path.posix.normalize(path.posix.join(docDir, folder))))) continue;
        }
        const candidates = [path.posix.normalize(path.posix.join(docDir, clean)), path.posix.normalize(clean)];
        if (!candidates.some((c) => all.has(c) || dirs.has(c) || c === ".")) drift.push({ doc, line: n, kind: "file", mention: target, detail: "no such file or folder in the repo" });
      }
      // API routes: "GET /users/:id"
      if (routes?.routes.length) for (const m of line.matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\s+`?(\/[\w/:{}<>.[\]-]*)/g)) {
        const key = normRoute(m[2]);
        if (routeKeys.has(key) || wildcards.some((w) => key.startsWith(w))) continue;
        // Docs often describe other services' APIs; only flag paths under a prefix this code serves.
        const first = key.split("/")[1];
        if (!first || !routePrefixes.has(first)) continue;
        drift.push({ doc, line: n, kind: "route", mention: `${m[1]} ${m[2]}`, detail: "no route with this path was found in the code" });
      }
    });
  }

  // A variable read indirectly (const NAME = "X"; env::var(NAME)) still appears in the code as a string.
  if (envCandidates.length) {
    const names = new Set(envCandidates.map((c) => c.mention));
    const found = new Set<string>();
    for (const f of repo.files) {
      if (!languageOf(f.path) || /\.(md|mdx|rst|txt)$/i.test(f.path) || f.size > 1_000_000) continue;
      const t = await readText(f.path);
      if (!t) continue;
      for (const nm of names) if (!found.has(nm) && t.includes(nm)) found.add(nm);
      if (found.size === names.size) break;
    }
    drift.push(...envCandidates.filter((c) => !found.has(c.mention)));
  }

  // The reverse: configuration the code reads that no doc or example mentions.
  const undocumented = env.variables
    .filter((v) => !v.provided && !mentionedVars.has(v.name) && !exampleVars.has(v.name) && v.uses.some((u) => !isTestFile(u.file)))
    .map((v) => ({ name: v.name, file: v.uses[0].file, line: v.uses[0].line }));

  const counts: Record<DriftKind, number> = { script: 0, "make-target": 0, "env-var": 0, file: 0, route: 0 };
  for (const d of drift) counts[d.kind]++;
  return { docs, drift, counts, undocumentedVars: undocumented.slice(0, 100) };
}
