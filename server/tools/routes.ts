// API Routes: every HTTP endpoint, found statically (comments stripped, no code executed).
// JS/TS: Express, Koa-router, Fastify, Hono, Elysia (incl. routers mounted from other files), NestJS,
//        Next.js app/pages API routes, SvelteKit +server files.
// Python: FastAPI (APIRouter prefixes, include_router), Flask (Blueprint url_prefix), Django urls.py.
// Go: net/http (incl. "GET /x" patterns), Gin, Echo, Fiber, Chi (incl. group variables).
// Rust: Axum, Actix Web, Rocket.
// Hand-written routing (match on the path) in Rust and JS workers.
import { LRU } from "../lru.ts";
import { getRepo, readText } from "../repo.ts";
import { importResolver, stripComments, langOf } from "./graph.ts";

export interface Route {
  method: string;      // GET, POST, … or ANY
  path: string;
  file: string;
  line: number;
  handler: string | null;
  framework: string;
}

const METHODS = ["get", "post", "put", "patch", "delete", "options", "head", "all"];
const lineAt = (src: string, i: number) => src.slice(0, i).split("\n").length;

export function joinPath(...parts: string[]) {
  const joined = parts.filter((p) => p !== undefined && p !== "").join("/").replace(/\/{2,}/g, "/");
  const p = joined.startsWith("/") ? joined : `/${joined}`;
  return p.length > 1 ? p.replace(/\/$/, "") : p;
}

/** First string literal (no interpolation) at the start of `s`. */
function literal(s: string): string | null {
  const m = s.match(/^\s*(["'`])((?:(?!\1)[^\\$\n]|\\.)*)\1/);
  return m ? m[2] : null;
}

/** The argument list of a call starting right after "(": returns the text up to the matching ")". */
function callArgs(src: string, openParen: number): string {
  let depth = 0;
  for (let i = openParen; i < src.length && i < openParen + 4000; i++) {
    const c = src[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return src.slice(openParen + 1, i); }
    else if (c === '"' || c === "'" || c === "`") { const end = src.indexOf(c, i + 1); if (end < 0) break; i = end; }
  }
  return src.slice(openParen + 1, openParen + 400);
}

const splitArgs = (args: string) => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const c of args) {
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c)) depth--;
    if (c === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

const handlerName = (arg: string | undefined): string | null => {
  if (!arg) return null;
  const a = arg.trim();
  if (/^(async\s*)?(\([^)]*\)|\w+)\s*=>/.test(a) || /^(async\s+)?function\b/.test(a)) return "(inline)";
  // Wrapper calls like asyncHandler(ctrl.list) or wrap(async (req) => …): report what's inside.
  const wrapped = a.match(/^[\w$.]+\s*\(([\s\S]*)\)$/);
  if (wrapped) return handlerName(splitArgs(wrapped[1])[0]);
  const m = a.match(/^[\w$.]+/);
  return m ? m[0] : null;
};

// ---------- JS / TS ----------

interface JsFile { routes: (Route & { recv: string })[]; mounts: { recv: string; prefix: string; child: string }[]; localPrefix: Map<string, string> }

async function scanJs(file: string, src: string, resolve: (from: string, spec: string) => any): Promise<JsFile> {
  const routes: JsFile["routes"] = [];
  const mounts: JsFile["mounts"] = [];
  const localPrefix = new Map<string, string>();

  // identifier → file it was imported from
  const imported = new Map<string, string>();
  const bind = (names: string, spec: string) => {
    const r = resolve(file, spec);
    if (r.kind !== "file") return;
    for (const n of names.replace(/[{}]/g, ",").split(",")) {
      const id = n.trim().split(/\s+as\s+/).pop()?.trim();
      if (id && /^[\w$]+$/.test(id)) imported.set(id, r.to);
    }
  };
  for (const m of src.matchAll(/^[ \t]*import\s+(?:type\s+)?([\w$\s{},*]+?)\s+from\s*["']([^"']+)["']/gm)) bind(m[1].replace(/\*\s+as\s+/, ""), m[2]);
  for (const m of src.matchAll(/\b(?:const|let|var)\s+([\w$]+|\{[^}]*\})\s*=\s*require\(\s*["']([^"']+)["']\s*\)/g)) bind(m[1], m[2]);

  // receiver.method("/path", ...handlers)
  const methodRe = new RegExp(`\\b([\\w$]+)\\s*\\.\\s*(${METHODS.join("|")})\\s*\\(`, "gi");
  for (const m of src.matchAll(methodRe)) {
    const open = m.index! + m[0].length - 1;
    const args = splitArgs(callArgs(src, open));
    const p = args[0] ? literal(args[0]) : null;
    if (p === null || args.length < 2 || !(p.startsWith("/") || p === "*" || p === "")) continue;
    routes.push({ recv: m[1], method: m[2].toUpperCase() === "ALL" ? "ANY" : m[2].toUpperCase(), path: p, file, line: lineAt(src, m.index!), handler: handlerName(args[args.length - 1]), framework: "express-like" });
  }
  // receiver.route("/path").get(...).post(...)
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*route\s*\(\s*(["'`])([^"'`]+)\2\s*\)((?:\s*\.\s*(?:get|post|put|patch|delete|all)\s*\([^)]*\))+)/gi)) {
    for (const c of m[4].matchAll(/\.\s*(get|post|put|patch|delete|all)\s*\(([^)]*)\)/gi)) {
      routes.push({ recv: m[1], method: c[1].toUpperCase() === "ALL" ? "ANY" : c[1].toUpperCase(), path: m[3], file, line: lineAt(src, m.index!), handler: handlerName(splitArgs(c[2]).pop()), framework: "express-like" });
    }
  }
  // fastify.route({ method: 'GET', url: '/x', handler })
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*route\s*\(\s*\{([\s\S]{0,600}?)\}\s*\)/g)) {
    const url = m[2].match(/\b(?:url|path)\s*:\s*(["'`])([^"'`]+)\1/)?.[2];
    if (!url) continue;
    const methods = m[2].match(/\bmethod\s*:\s*(\[[^\]]*\]|["'`][A-Za-z]+["'`])/)?.[1].match(/[A-Za-z]+/g) ?? ["ANY"];
    for (const meth of methods) routes.push({ recv: m[1], method: meth.toUpperCase(), path: url, file, line: lineAt(src, m.index!), handler: m[2].match(/\bhandler\s*:\s*([\w$.]+)/)?.[1] ?? null, framework: "fastify" });
  }
  // Mounts: app.use("/prefix", router) · app.route("/prefix", sub) (Hono) · fastify.register(plugin, { prefix })
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*(use|route)\s*\(/g)) {
    const args = splitArgs(callArgs(src, m.index! + m[0].length - 1));
    const prefix = args[0] ? literal(args[0]) : null;
    const rest = prefix !== null ? args.slice(1) : args;
    if (m[2] === "route" && prefix === null) continue;
    for (const a of rest) {
      const id = a.match(/^([\w$]+)(?:\.[\w$]+)*(\(\))?$/)?.[1];
      if (!id) continue;
      if (imported.has(id)) mounts.push({ recv: m[1], prefix: prefix ?? "", child: imported.get(id)! });
      else localPrefix.set(id, joinPath(localPrefix.get(m[1]) ?? "", prefix ?? ""));
    }
  }
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*register\s*\(\s*([\w$]+)\s*,\s*\{[^}]*\bprefix\s*:\s*(["'`])([^"'`]+)\3/g)) {
    if (imported.has(m[2])) mounts.push({ recv: m[1], prefix: m[4], child: imported.get(m[2])! });
  }
  return { routes, mounts, localPrefix };
}

function scanNest(file: string, src: string): Route[] {
  if (!/@Controller\s*\(/.test(src)) return [];
  const out: Route[] = [];
  const ctrl = [...src.matchAll(/@Controller\s*\(\s*(?:(["'`])([^"'`]*)\1|\{[^}]*\bpath\s*:\s*(["'`])([^"'`]*)\3[^}]*\})?\s*\)/g)];
  for (let c = 0; c < ctrl.length; c++) {
    const prefix = ctrl[c][2] ?? ctrl[c][4] ?? "";
    const end = ctrl[c + 1]?.index ?? src.length;
    const body = src.slice(ctrl[c].index!, end);
    for (const m of body.matchAll(/@(Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(\s*(?:(["'`])([^"'`]*)\2)?\s*\)\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*(?:public\s+|private\s+|protected\s+)?(?:async\s+)?([\w$]+)\s*\(/g)) {
      out.push({ method: m[1] === "All" ? "ANY" : m[1].toUpperCase(), path: joinPath(prefix, m[3] ?? ""), file, line: lineAt(src, ctrl[c].index! + m.index!), handler: m[4], framework: "nestjs" });
    }
  }
  return out;
}

/** Next.js app/pages API routes and SvelteKit +server files: the path comes from the folder. */
function scanFileRoutes(file: string, src: string): Route[] {
  const seg = (dir: string) =>
    dir.split("/").filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("@"))
      .map((s) => s.replace(/^\[\[?\.\.\.(\w+)\]?\]$/, "*$1").replace(/^\[(\w+)\]$/, ":$1")).join("/");
  const exported = (re: RegExp) => [...src.matchAll(re)].map((m) => ({ method: m[1], line: lineAt(src, m.index!) }));
  const verbs = /^[ \t]*export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/gm;

  let m = file.match(/(?:^|\/)app\/(.*?)\/?route\.[jt]sx?$/);
  if (m) return exported(verbs).map((e) => ({ method: e.method, path: joinPath(seg(m![1])), file, line: e.line, handler: e.method, framework: "next-app" }));
  m = file.match(/(?:^|\/)pages\/(api\/.*?)\.[jt]sx?$/);
  if (m) {
    const p = joinPath(seg(m[1].replace(/\/index$/, "")));
    const methods = [...new Set([...src.matchAll(/req\.method\s*===?\s*["'](\w+)["']/g)].map((x) => x[1].toUpperCase()))];
    return (methods.length ? methods : ["ANY"]).map((method) => ({ method, path: p, file, line: 1, handler: "default", framework: "next-pages" }));
  }
  m = file.match(/(?:^|\/)routes\/(.*?)\/?\+server\.[jt]s$/);
  if (m) return exported(verbs).map((e) => ({ method: e.method, path: joinPath(seg(m![1])), file, line: e.line, handler: e.method, framework: "sveltekit" }));
  return [];
}

// ---------- Python ----------

interface PyFile { routes: (Route & { recv: string })[]; prefixes: Map<string, string>; includes: { child: string; prefix: string }[] }

function scanPython(file: string, src: string, resolve: (from: string, spec: string) => any): PyFile {
  const routes: PyFile["routes"] = [];
  const prefixes = new Map<string, string>();
  const includes: PyFile["includes"] = [];
  // Router / Blueprint prefixes declared in this file.
  for (const m of src.matchAll(/^(\w+)\s*=\s*(?:\w+\.)?APIRouter\s*\(([^)]*)\)/gm)) prefixes.set(m[1], m[2].match(/prefix\s*=\s*["']([^"']*)["']/)?.[1] ?? "");
  for (const m of src.matchAll(/^(\w+)\s*=\s*(?:\w+\.)?Blueprint\s*\(([^)]*)\)/gm)) prefixes.set(m[1], m[2].match(/url_prefix\s*=\s*["']([^"']*)["']/)?.[1] ?? "");

  // FastAPI / Flask 2 style: @recv.get("/x") ; Flask: @recv.route("/x", methods=[...])
  for (const m of src.matchAll(/^[ \t]*@(\w+)\.(get|post|put|patch|delete|options|head|api_route|route|websocket)\s*\(\s*(["'])([^"']*)\3([^)]*)\)\s*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    let methods = [m[2].toUpperCase()];
    if (m[2] === "route" || m[2] === "api_route") methods = m[5].match(/methods\s*=\s*\[([^\]]*)\]/)?.[1].match(/\w+/g)?.map((x) => x.toUpperCase()) ?? ["GET"];
    if (m[2] === "websocket") methods = ["WS"];
    for (const method of methods) routes.push({ recv: m[1], method, path: m[4], file, line: lineAt(src, m.index!), handler: m[6], framework: m[2] === "route" ? "flask" : "fastapi" });
  }
  // include_router(x, prefix="/v1") / register_blueprint(x, url_prefix="/v1") where x comes from another module.
  const imported = new Map<string, string>();
  for (const m of src.matchAll(/^[ \t]*from\s+([.\w]+)\s+import\s+([^\n]+)/gm)) {
    for (const part of m[2].replace(/[()]/g, "").split(",")) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (!name) continue;
      // The imported name may be a submodule (`from .routers import items` → routers/items.py)
      // or an object inside the module (`from .users import router` → users.py).
      const sub = /^\.+$/.test(m[1]) ? m[1] + name.trim() : `${m[1]}.${name.trim()}`;
      const asModule = resolve(file, sub);
      const r = asModule.kind === "file" && !asModule.to.endsWith("__init__.py") ? asModule : resolve(file, m[1]);
      if (r.kind === "file") imported.set((alias ?? name).trim(), r.to);
    }
  }
  for (const m of src.matchAll(/\b(?:include_router|register_blueprint)\s*\(\s*([\w.]+)\s*(?:,([^)]*))?\)/g)) {
    const id = m[1].split(".")[0];
    const prefix = m[2]?.match(/(?:url_)?prefix\s*=\s*["']([^"']*)["']/)?.[1] ?? "";
    if (imported.has(id)) includes.push({ child: imported.get(id)!, prefix });
  }
  // Django urls.py
  if (/(^|\/)urls\.py$/.test(file)) {
    for (const m of src.matchAll(/\b(re_)?path\s*\(\s*r?(["'])([^"']*)\2\s*,\s*([\w.]+)/g)) {
      if (m[4] === "include") continue;
      routes.push({ recv: "", method: "ANY", path: joinPath(m[3].replace(/^\^|\$$/g, "")), file, line: lineAt(src, m.index!), handler: m[4], framework: "django" });
    }
  }
  return { routes, prefixes, includes };
}

// ---------- Go ----------

function scanGo(file: string, src: string): Route[] {
  const out: Route[] = [];
  const groups = new Map<string, string>(); // v1 := r.Group("/v1")
  for (const m of src.matchAll(/\b(\w+)\s*:?=\s*(\w+)\.(?:Group|Route)\s*\(\s*"([^"]*)"/g)) groups.set(m[1], joinPath(groups.get(m[2]) ?? "", m[3]));
  // Gin/Echo uppercase, Chi/Fiber capitalised
  for (const m of src.matchAll(/\b(\w+)\.(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|Any|Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(\s*"([^"]*)"\s*,\s*([^)\n]*)/g)) {
    const method = /^(any|all)$/i.test(m[2]) ? "ANY" : m[2].toUpperCase();
    out.push({ method, path: joinPath(groups.get(m[1]) ?? "", m[3]), file, line: lineAt(src, m.index!), handler: handlerName(splitArgs(m[4]).pop()), framework: /^[A-Z]+$/.test(m[2]) ? "gin/echo" : "chi/fiber" });
  }
  // net/http: HandleFunc("GET /x", h) or Handle("/x", h)
  for (const m of src.matchAll(/\b(\w+)\.(HandleFunc|Handle)\s*\(\s*"(?:([A-Z]+)\s+)?([^"]*)"\s*,\s*([^)\n]*)/g)) {
    out.push({ method: m[3] ?? "ANY", path: joinPath(groups.get(m[1]) ?? "", m[4]), file, line: lineAt(src, m.index!), handler: handlerName(splitArgs(m[5]).pop()), framework: "net/http" });
  }
  return out;
}

// ---------- Rust ----------

function scanRust(file: string, src: string): Route[] {
  const out: Route[] = [];
  // Axum: .route("/x", get(h).post(h2))
  for (const m of src.matchAll(/\.route\s*\(\s*"([^"]*)"\s*,\s*/g)) {
    const args = callArgs(src, m.index! + m[0].indexOf("("));
    const handlers = args.slice(args.indexOf(",") + 1);
    for (const h of handlers.matchAll(/\b(get|post|put|patch|delete|options|head|any)(?:_service)?\s*\(\s*([\w:]+)?/g)) {
      out.push({ method: h[1] === "any" ? "ANY" : h[1].toUpperCase(), path: m[1], file, line: lineAt(src, m.index!), handler: h[2] ?? null, framework: "axum" });
    }
  }
  // Actix / Rocket attributes: #[get("/x")] fn handler
  for (const m of src.matchAll(/#\[(get|post|put|patch|delete|head|options)\s*\(\s*"([^"]*)"[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g)) {
    out.push({ method: m[1].toUpperCase(), path: m[2], file, line: lineAt(src, m.index!), handler: m[3], framework: /rocket/.test(src) ? "rocket" : "actix" });
  }
  // Actix: web::resource("/x").route(web::get().to(h))
  for (const m of src.matchAll(/web::resource\s*\(\s*"([^"]*)"\s*\)((?:\s*\.route\s*\(\s*web::\w+\(\)\s*\.to\s*\(\s*[\w:]+\s*\)\s*\))+)/g)) {
    for (const r of m[2].matchAll(/web::(\w+)\(\)\s*\.to\s*\(\s*([\w:]+)/g)) {
      out.push({ method: r[1].toUpperCase(), path: m[1], file, line: lineAt(src, m.index!), handler: r[2], framework: "actix" });
    }
  }
  // Hand-written routing (Cloudflare Workers, hyper, …) in files that read the request path.
  if (/\.path\(\)|uri\(\)\.path|\bpath\s*\(\s*\)/.test(src)) {
    for (const m of src.matchAll(/\(\s*Method::(\w+)\s*,\s*"(\/[^"]*)"\s*\)\s*=>\s*([\w:]+)?/g)) {
      out.push({ method: m[1].toUpperCase(), path: m[2], file, line: lineAt(src, m.index!), handler: m[3] ?? null, framework: "manual" });
    }
    for (const m of src.matchAll(/path\(\)\s*==\s*"(\/[^"]*)"/g)) out.push({ method: "ANY", path: m[1], file, line: lineAt(src, m.index!), handler: null, framework: "manual" });
    for (const m of src.matchAll(/path\(\)\s*\.\s*strip_prefix\(\s*"(\/[^"]*)"/g)) out.push({ method: "ANY", path: joinPath(m[1], "*"), file, line: lineAt(src, m.index!), handler: null, framework: "manual" });
    for (const m of src.matchAll(/^[ \t]*"(\/[^"]*)"(?:\s*\|\s*"\/[^"]*")*\s*=>/gm)) out.push({ method: "ANY", path: m[1], file, line: lineAt(src, m.index!), handler: null, framework: "manual" });
  }
  return out;
}

/** Hand-written routing in JS (Workers, Deno, Bun.serve): pathname === "/x", case "/x": */
function scanManualJs(file: string, src: string): Route[] {
  if (!/\bpathname\b/.test(src)) return [];
  // Only server code: browser code compares location.pathname for client-side navigation.
  if (!/\b(req|request)\.url\b|export\s+default\s*\{[\s\S]{0,200}?\bfetch\b|\b(Bun|Deno)\.serve\b|addEventListener\(\s*["']fetch["']|createServer\s*\(/.test(src)) return [];
  const out: Route[] = [];
  for (const m of src.matchAll(/pathname\s*===?\s*["'`](\/[^"'`$]*)["'`]/g)) out.push({ method: "ANY", path: m[1], file, line: lineAt(src, m.index!), handler: null, framework: "manual" });
  for (const m of src.matchAll(/\bcase\s+["'`](\/[^"'`$]*)["'`]\s*:/g)) out.push({ method: "ANY", path: m[1], file, line: lineAt(src, m.index!), handler: null, framework: "manual" });
  return out;
}

// ---------- Main ----------

const cache = new LRU<string, RoutesResult>(8);

export interface RoutesResult {
  routes: Route[];
  frameworks: { name: string; count: number }[];
  duplicates: { method: string; path: string; locations: { file: string; line: number }[] }[];
}

export async function apiRoutes(): Promise<RoutesResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const resolve = await importResolver();
  const routes: Route[] = [];
  const js = new Map<string, JsFile>();
  const py = new Map<string, PyFile>();
  const isTest = (p: string) => /(^|\/)(__tests__|tests?|spec|e2e|testdata|fixtures?)\/|\.(test|spec)\.[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$/.test(p);

  for (const f of repo.files) {
    const lang = langOf(f.path);
    if (!lang || f.size > 512_000 || isTest(f.path) || /\.d\.ts$|\.min\.js$/.test(f.path)) continue;
    const raw = await readText(f.path);
    if (!raw) continue;
    const src = stripComments(raw, lang);
    if (lang === "js") {
      routes.push(...scanFileRoutes(f.path, src), ...scanNest(f.path, src), ...scanManualJs(f.path, src));
      if (/\.\s*(get|post|put|patch|delete|all|route|use|register)\s*\(/i.test(src)) js.set(f.path, await scanJs(f.path, src, resolve));
    } else if (lang === "py") {
      if (/@\w+\.\w+\(|include_router|register_blueprint|\bpath\(/.test(src)) py.set(f.path, scanPython(f.path, src, resolve));
    } else if (lang === "go") routes.push(...scanGo(f.path, src));
    else if (lang === "rs") routes.push(...scanRust(f.path, src));
  }

  // JS: prefixes from routers mounted in other files (app.use("/api", usersRouter)).
  const jsPrefixes = new Map<string, Set<string>>();
  const visit = (file: string, prefix: string, depth: number) => {
    const set = jsPrefixes.get(file) ?? new Set<string>();
    if (set.has(prefix) || depth > 8) return;
    set.add(prefix); jsPrefixes.set(file, set);
    for (const m of js.get(file)?.mounts ?? []) {
      const local = js.get(file)!.localPrefix.get(m.recv) ?? "";
      visit(m.child, joinPath(prefix, local, m.prefix), depth + 1);
    }
  };
  const mountedChildren = new Set([...js.values()].flatMap((f) => f.mounts.map((m) => m.child)));
  for (const file of js.keys()) if (!mountedChildren.has(file)) visit(file, "", 0);
  for (const [file, info] of js) {
    for (const prefix of jsPrefixes.get(file) ?? [""]) {
      for (const r of info.routes) {
        const { recv, ...route } = r;
        routes.push({ ...route, path: joinPath(prefix, info.localPrefix.get(recv) ?? "", r.path) });
      }
    }
  }

  // Python: router prefixes plus include_router/register_blueprint prefixes from other modules.
  const pyPrefixes = new Map<string, Set<string>>();
  const pvisit = (file: string, prefix: string, depth: number) => {
    const set = pyPrefixes.get(file) ?? new Set<string>();
    if (set.has(prefix) || depth > 8) return;
    set.add(prefix); pyPrefixes.set(file, set);
    for (const inc of py.get(file)?.includes ?? []) pvisit(inc.child, joinPath(prefix, inc.prefix), depth + 1);
  };
  const included = new Set([...py.values()].flatMap((f) => f.includes.map((i) => i.child)));
  for (const file of py.keys()) if (!included.has(file)) pvisit(file, "", 0);
  for (const [file, info] of py) {
    for (const prefix of pyPrefixes.get(file) ?? [""]) {
      for (const r of info.routes) {
        const { recv, ...route } = r;
        routes.push({ ...route, path: joinPath(prefix, info.prefixes.get(recv) ?? "", r.path) });
      }
    }
  }

  // De-duplicate identical findings, then report the same method+path defined in two places.
  const seen = new Set<string>();
  const unique = routes.filter((r) => { const k = `${r.method} ${r.path} ${r.file}:${r.line}`; if (seen.has(k)) return false; seen.add(k); return true; });
  unique.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  const byKey = new Map<string, Route[]>();
  for (const r of unique) byKey.set(`${r.method} ${r.path}`, [...(byKey.get(`${r.method} ${r.path}`) ?? []), r]);
  const duplicates = [...byKey.entries()]
    .filter(([, list]) => new Set(list.map((r) => r.file)).size > 1)
    .map(([k, list]) => ({ method: k.split(" ")[0], path: k.slice(k.indexOf(" ") + 1), locations: list.map((r) => ({ file: r.file, line: r.line })) }));

  const fw = new Map<string, number>();
  for (const r of unique) fw.set(r.framework, (fw.get(r.framework) ?? 0) + 1);
  const result: RoutesResult = {
    routes: unique,
    frameworks: [...fw.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    duplicates,
  };
  cache.set(key, result);
  return result;
}

export const __test = { joinPath, literal, splitArgs };
