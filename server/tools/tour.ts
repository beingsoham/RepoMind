// Codebase Tour: a reading order for someone new to the repo, from what it is, to where it starts,
// to the code everything else depends on. Exportable as a VS Code CodeTour (.tour) file.
import path from "node:path";
import { getRepo, readText } from "../repo.ts";
import { dependencyGraph } from "./graph.ts";
import { stack } from "./stack.ts";
import { apiRoutes } from "./routes.ts";
import { envMap } from "./env.ts";
import { isTestFile } from "./blast.ts";
import { allSymbols } from "./symbols.ts";
import { dataModel } from "./datamodel.ts";

export interface TourStep { file: string; line: number; title: string; description: string; kind: string }

const ENTRY = /(^|\/)(src\/)?(main|index|app|server|cli)\.[cm]?[jt]sx?$|(^|\/)src\/main\.rs$|(^|\/)src\/lib\.rs$|(^|\/)main\.go$|(^|\/)cmd\/[^/]+\/main\.go$|(^|\/)(manage|__main__|main|app|wsgi|asgi)\.py$/;
// The first line that creates or starts the program.
const START_LINE = /\b(fn\s+main\s*\(|func\s+main\s*\(|def\s+main\s*\(|if\s+__name__\s*==|createRoot\s*\(|ReactDOM\.render|(express|fastify|koa|createApp|createServer)\s*\(|new\s+(Hono|Elysia|Koa|\w*App)\s*\(|\.listen\s*\(|app\s*=\s*(FastAPI|Flask)\()/;

async function lineMatching(file: string, re: RegExp) {
  const text = await readText(file);
  if (!text) return 1;
  const i = text.split("\n").findIndex((l) => re.test(l));
  return i >= 0 ? i + 1 : 1;
}

export async function codebaseTour() {
  const repo = getRepo();
  const all = repo.files.map((f) => f.path);
  const graph = await dependencyGraph();
  const steps: TourStep[] = [];
  const used = new Set<string>();
  const push = (s: TourStep) => { if (!used.has(s.file) && all.includes(s.file)) { used.add(s.file); steps.push(s); } };
  const symbols = await allSymbols().catch(() => []);
  const exportsOf = (f: string) => symbols.filter((s) => s.file === f && s.exported && s.kind !== "method").slice(0, 4).map((s) => s.name);

  // 1. What it is
  const readme = all.find((p) => /^readme(\.\w+)?$/i.test(p));
  if (readme) push({ file: readme, line: 1, kind: "overview", title: "Start with what the project says about itself", description: "Read the README for the purpose, how to run it and any conventions the authors care about." });

  // 2. Dependencies and scripts
  const st = await stack();
  const manifest = st.manifests.find((m) => !m.includes("/")) ?? st.manifests[0];
  if (manifest) push({ file: manifest, line: 1, kind: "manifest", title: "See what it's built with", description: `The main manifest lists dependencies${manifest.endsWith("package.json") ? " and the npm scripts you'll run" : ""}. Detected stack: ${st.technologies.slice(0, 6).map((t) => t.name).join(", ") || "n/a"}.` });

  // 3. Entry points: conventional names, preferring the ones that reach the most code.
  const out = new Map<string, string[]>();
  for (const e of graph.edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const reach = (f: string) => { const seen = new Set([f]); const q = [f]; while (q.length) for (const n of out.get(q.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); } return seen.size - 1; };
  const entries = graph.nodes.filter((n) => ENTRY.test(n.id) && !isTestFile(n.id)).map((n) => ({ id: n.id, reach: reach(n.id) })).sort((a, b) => b.reach - a.reach).slice(0, 3);
  for (const e of entries) {
    push({ file: e.id, line: await lineMatching(e.id, START_LINE), kind: "entry", title: `Where it starts: ${path.posix.basename(e.id)}`, description: `An entry point. From here the code reaches ${e.reach} other file${e.reach === 1 ? "" : "s"} through imports. Follow what it sets up first.` });
  }

  // 4. Core modules: most depended-on files, in the order the entry points reach them.
  const hubs = graph.nodes.filter((n) => n.importedBy >= 2 && !isTestFile(n.id) && !n.id.endsWith("/")).sort((a, b) => b.importedBy - a.importedBy).slice(0, 6);
  for (const h of hubs) {
    const names = exportsOf(h.id);
    push({ file: h.id, line: 1, kind: "core", title: `Core: ${path.posix.basename(h.id)}`, description: `Imported by ${h.importedBy} files, so it's shared vocabulary for the rest of the code${names.length ? `. Defines ${names.join(", ")}` : ""}. Changes here ripple widely.` });
  }

  // 5. HTTP surface
  const routes = await apiRoutes().catch(() => null);
  const routeFiles = new Map<string, number>();
  for (const r of routes?.routes ?? []) routeFiles.set(r.file, (routeFiles.get(r.file) ?? 0) + 1);
  const topRoute = [...routeFiles.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topRoute) {
    const first = routes!.routes.find((r) => r.file === topRoute[0])!;
    push({ file: topRoute[0], line: first.line, kind: "api", title: "The API surface", description: `${topRoute[1]} HTTP endpoint${topRoute[1] > 1 ? "s are" : " is"} defined here (${routes!.routes.length} in total). Each route points to the handler that does the work.` });
  }

  // 6. Data model
  const dm = await dataModel().catch(() => null);
  if (dm?.entities.length) {
    const e = dm.entities[0];
    push({ file: e.file, line: e.line, kind: "data", title: "The data model", description: `${dm.entities.length} entit${dm.entities.length === 1 ? "y" : "ies"} (${dm.sources.join(", ")}): ${dm.entities.slice(0, 6).map((x) => x.name).join(", ")}. Knowing the data makes the rest of the code read faster.` });
  }

  // 7. Configuration
  const env = await envMap().catch(() => null);
  const envFiles = new Map<string, number>();
  for (const v of env?.variables ?? []) if (!v.provided) for (const u of v.uses) if (!isTestFile(u.file)) envFiles.set(u.file, (envFiles.get(u.file) ?? 0) + 1);
  const topEnv = [...envFiles.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topEnv && topEnv[1] >= 2) push({ file: topEnv[0], line: await lineMatching(topEnv[0], /env/i), kind: "config", title: "How it's configured", description: `Reads ${topEnv[1]} environment variables. These change how the app behaves between your machine and production.` });

  // 8. A test, to see how the code is meant to be used
  const hubSet = new Set(hubs.map((h) => h.id));
  const test = graph.edges.find((e) => isTestFile(e.from) && hubSet.has(e.to))?.from ?? all.find(isTestFile);
  if (test) push({ file: test, line: 1, kind: "test", title: "How it's tested", description: "Tests show how the code is meant to be called, and what the authors care about not breaking." });

  return { steps, generatedFor: repo.name };
}

/** VS Code CodeTour format: https://github.com/microsoft/codetour */
export function toCodeTour(name: string, steps: TourStep[]) {
  return {
    $schema: "https://aka.ms/codetour-schema",
    title: `Getting started with ${name}`,
    description: "Generated by RepoMind from the code's structure.",
    steps: steps.map((s) => ({ file: s.file, line: s.line, title: s.title, description: s.description })),
  };
}
