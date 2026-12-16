// HAR → endpoint model. Everything here is pure and deterministic: no network, no AI.
import type {
  ApiModel, BodyInfo, Endpoint, GraphqlInfo, Har, HarEntry, HarHeader, HostInfo, Param, ResponseInfo, SecurityScheme,
} from "./types";
import { Shape, typedValue } from "./infer";
import { PARAM, paramNames, templatePaths, type PathCall } from "./paths";
import { camel, pascal, singular, words } from "./names";
import { redactExample, redactNamed } from "./redact";

export interface BuildOptions {
  /** Which host to build for. Defaults to the host with the most API calls. */
  host?: string;
  examples?: "redacted" | "none";
  /** Also treat unknown, non-asset requests as API calls. */
  includeAll?: boolean;
}

export const MAX_ENTRIES = 50_000;
const MAX_BODY = 5_000_000;
const MAX_SAMPLES = 300;

// ---------------------------------------------------------------------------------------------
// Reading the HAR
// ---------------------------------------------------------------------------------------------

export function parseHar(text: string): Har {
  let data: any;
  try { data = JSON.parse(text); }
  catch { throw new Error("That file isn't valid JSON, so it can't be a HAR capture."); }
  const entries = data?.log?.entries;
  if (!Array.isArray(entries)) throw new Error("That doesn't look like a HAR file (it has no log.entries). In Chrome: DevTools → Network → right-click → \"Save all as HAR with content\".");
  return { log: { entries: entries.slice(0, MAX_ENTRIES).filter((e: unknown) => e && typeof e === "object") } };
}

const hdr = (list: HarHeader[] | undefined, name: string) => {
  if (!Array.isArray(list)) return undefined;
  const n = name.toLowerCase();
  const h = list.find((x) => typeof x?.name === "string" && x.name.toLowerCase() === n);
  return typeof h?.value === "string" ? h.value : undefined;
};
const mimeOf = (s?: string) => (typeof s === "string" ? s : "").split(";")[0].trim().toLowerCase();
const isJsonMime = (m: string) => /json/.test(m) && m !== "application/manifest+json";
const isXmlMime = (m: string) => /xml/.test(m) && !/html|svg/.test(m);
const STATIC_MIME = /^(text\/(html|css|javascript|x-component)|application\/(javascript|x-javascript|ecmascript|wasm|font|x-font|octet-stream|pdf|zip|manifest\+json)|image\/|font\/|video\/|audio\/)/;
const STATIC_TYPES = new Set(["document", "stylesheet", "image", "media", "font", "script", "texttrack", "manifest", "prefetch", "ping", "cspviolationreport", "preflight", "signedexchange"]);
const TRACKER = /(google-analytics|googletagmanager|doubleclick|googlesyndication|connect\.facebook|facebook\.net|hotjar|segment\.(io|com)|mixpanel|amplitude|sentry\.io|datadoghq|clarity\.ms|fullstory|logrocket|intercom|hubspot|newrelic|nr-data|bugsnag|optimizely|cloudflareinsights|scorecardresearch|taboola|outbrain|adservice|googleadservices|gstatic\.com|googleapis\.com\/(css|webfonts))/i;

type Skip = "preflight" | "invalid" | "failed" | "tracker" | "static";
type Cls = { ok: true; url: URL } | { ok: false; skip: Skip };

function classify(e: HarEntry, includeAll: boolean): Cls {
  const method = (e.request?.method ?? "GET").toUpperCase();
  if (method === "OPTIONS") return { ok: false, skip: "preflight" };
  let url: URL;
  try { url = new URL(String(e.request?.url ?? "")); } catch { return { ok: false, skip: "invalid" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, skip: "invalid" };
  if (!e.response?.status || e._error) return { ok: false, skip: "failed" };
  if (TRACKER.test(url.hostname) || /^\/cdn-cgi\//.test(url.pathname)) return { ok: false, skip: "tracker" };

  const rt = typeof e._resourceType === "string" ? e._resourceType.toLowerCase() : "";
  if (rt && STATIC_TYPES.has(rt)) return { ok: false, skip: "static" };
  const mime = mimeOf(e.response.content?.mimeType || hdr(e.response.headers, "content-type"));
  const reqMime = mimeOf(e.request?.postData?.mimeType || hdr(e.request?.headers, "content-type"));

  if (rt === "xhr" || rt === "fetch" || rt === "eventsource") {
    return /^(image|font|video|audio)\/|css|javascript|wasm/.test(mime) ? { ok: false, skip: "static" } : { ok: true, url };
  }
  if (mime === "text/html") return { ok: false, skip: "static" };
  if (isJsonMime(mime) || isXmlMime(mime) || isJsonMime(reqMime) || /\/(api|graphql|rest)(\/|$)/i.test(url.pathname)) return { ok: true, url };
  if (includeAll && !STATIC_MIME.test(mime)) return { ok: true, url };
  return { ok: false, skip: "static" };
}

export function listHosts(har: Har, includeAll = false): HostInfo[] {
  const counts = new Map<string, HostInfo>();
  for (const e of har.log.entries) {
    const c = classify(e, includeAll);
    if (!c.ok) continue;
    const info = counts.get(c.url.host) ?? { host: c.url.host, origin: c.url.origin, calls: 0 };
    info.calls++;
    counts.set(c.url.host, info);
  }
  return [...counts.values()].sort((a, b) => b.calls - a.calls || a.host.localeCompare(b.host));
}

function decodeBody(c?: { text?: string; encoding?: string }): string | undefined {
  if (typeof c?.text !== "string" || !c.text) return undefined;
  if (c.encoding === "base64") {
    try {
      const bin = atob(c.text);
      return new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
    } catch { return undefined; }
  }
  return c.text;
}

function parseJson(text: string | undefined): { ok: true; value: unknown } | { ok: false } {
  if (!text || text.length > MAX_BODY) return { ok: false };
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; }
}

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// ---------------------------------------------------------------------------------------------
// Per-call extraction
// ---------------------------------------------------------------------------------------------

interface Call {
  method: string;
  segs: string[];
  query: [string, string][];
  headers: HarHeader[];
  cookieNames: string[];
  status: number;
  statusText?: string;
  reqMime: string;
  reqJson?: unknown;
  reqText?: string;
  reqParams?: { name: string; value?: string; fileName?: string }[];
  respMime: string;
  respText?: string;
  respJson?: unknown;
  respIsJson: boolean;
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 301: "Moved Permanently", 302: "Found", 304: "Not Modified",
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict",
  410: "Gone", 422: "Unprocessable Entity", 429: "Too Many Requests", 500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable",
};

function extract(e: HarEntry, url: URL): Call {
  const req = e.request ?? {};
  const res = e.response ?? {};
  const headers = Array.isArray(req.headers) ? req.headers.filter((h) => h && typeof h.name === "string") : [];
  const cookieNames = new Set<string>();
  for (const c of req.cookies ?? []) if (typeof c?.name === "string") cookieNames.add(c.name);
  const cookieHeader = hdr(headers, "cookie");
  if (cookieHeader) for (const part of cookieHeader.split(";")) { const n = part.split("=")[0].trim(); if (n) cookieNames.add(n); }

  const reqMime = mimeOf(req.postData?.mimeType || hdr(headers, "content-type"));
  const reqText = req.postData?.text;
  const respMime = mimeOf(res.content?.mimeType || hdr(res.headers, "content-type"));
  const respText = decodeBody(res.content);
  const respParsed = isJsonMime(respMime) || (!respMime && respText?.trim().startsWith("{")) ? parseJson(respText) : { ok: false as const };
  const reqParsed = isJsonMime(reqMime) || (!reqMime && reqText?.trim().startsWith("{")) ? parseJson(reqText) : { ok: false as const };

  return {
    method: (req.method ?? "GET").toUpperCase(),
    segs: url.pathname.split("/").filter(Boolean).map(safeDecode),
    query: [...url.searchParams.entries()],
    headers,
    cookieNames: [...cookieNames],
    status: res.status ?? 0,
    statusText: typeof res.statusText === "string" ? res.statusText : undefined,
    reqMime,
    reqJson: reqParsed.ok ? reqParsed.value : undefined,
    reqText,
    reqParams: Array.isArray(req.postData?.params) ? req.postData!.params : undefined,
    respMime,
    respText,
    respJson: respParsed.ok ? respParsed.value : undefined,
    respIsJson: respParsed.ok,
  };
}

/** Scalars (lower-cased) in the first two levels of a response, to detect "the response repeats the path value". */
function echoValues(v: unknown): Set<string> | undefined {
  const o = Array.isArray(v) ? v[0] : v;
  if (!o || typeof o !== "object") return undefined;
  const out = new Set<string>();
  const walk = (x: unknown, depth: number) => {
    if (out.size >= 60) return;
    if (typeof x === "string" && x.length <= 80) out.add(x.toLowerCase());
    else if (typeof x === "number") out.add(String(x));
    else if (depth < 2 && x && typeof x === "object" && !Array.isArray(x)) for (const val of Object.values(x as Record<string, unknown>).slice(0, 40)) walk(val, depth + 1);
  };
  walk(o, 0);
  return out;
}

function topKeys(v: unknown): Set<string> | undefined {
  const o = Array.isArray(v) ? v[0] : v;
  if (o && typeof o === "object" && !Array.isArray(o)) return new Set(Object.keys(o));
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// GraphQL
// ---------------------------------------------------------------------------------------------

function graphqlOps(c: Call, path: string): { name: string; kind: string }[] | null {
  if (c.method !== "POST") return null;
  const bodies = Array.isArray(c.reqJson) ? c.reqJson : c.reqJson ? [c.reqJson] : [];
  const ops: { name: string; kind: string }[] = [];
  for (const b of bodies) {
    const q = (b as any)?.query;
    if (typeof q !== "string") continue;
    const head = q.replace(/#[^\n]*/g, "").trim();
    if (!/^(query|mutation|subscription|fragment|\{)/.test(head)) continue;
    const m = /^(query|mutation|subscription)\b\s*([A-Za-z_]\w*)?/.exec(head);
    const opName = typeof (b as any).operationName === "string" ? (b as any).operationName : m?.[2];
    ops.push({ name: opName || "anonymous", kind: m?.[1] ?? "query" });
  }
  if (ops.length) return ops;
  return /\/graphql\/?$/i.test(path) && c.reqJson !== undefined ? [{ name: "anonymous", kind: "query" }] : null;
}

// ---------------------------------------------------------------------------------------------
// Authentication detection (names only; secret values are never read into the model)
// ---------------------------------------------------------------------------------------------

const API_KEY_HEADERS = ["x-api-key", "api-key", "apikey", "x-auth-token", "x-access-token", "x-token"];
const JWT = /^eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*$/;

function detectAuth(c: Call, schemes: Record<string, SecurityScheme>): string[] {
  const found: string[] = [];
  const authz = hdr(c.headers, "authorization");
  if (authz) {
    if (/^bearer\s+/i.test(authz)) {
      const token = authz.replace(/^bearer\s+/i, "").trim();
      schemes.bearerAuth ??= { type: "http", scheme: "bearer", ...(JWT.test(token) ? { bearerFormat: "JWT" } : {}) };
      found.push("bearerAuth");
    } else if (/^basic\s+/i.test(authz)) {
      schemes.basicAuth ??= { type: "http", scheme: "basic" };
      found.push("basicAuth");
    } else {
      schemes.authorizationHeader ??= { type: "apiKey", in: "header", name: "Authorization" };
      found.push("authorizationHeader");
    }
  }
  for (const h of c.headers) {
    const lower = h.name.toLowerCase();
    if (API_KEY_HEADERS.includes(lower)) {
      const key = `${camel(lower)}Auth`;
      schemes[key] ??= { type: "apiKey", in: "header", name: h.name };
      found.push(key);
    }
  }
  for (const name of c.cookieNames.filter((n) => /(sess|sid|auth|token|jwt|login|remember)/i.test(n)).slice(0, 3)) {
    const key = `cookieAuth${pascal(name) || "Session"}`;
    schemes[key] ??= { type: "apiKey", in: "cookie", name };
    found.push(key);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// Endpoint accumulation
// ---------------------------------------------------------------------------------------------

interface BodyAcc { count: number; shape: Shape; example?: unknown; samples: number }
interface Acc {
  method: string;
  templ: string[];
  names: string[];
  calls: number;
  query: Map<string, { seen: number; shape: Shape; example?: string }>;
  headerSeen: Map<string, { seen: number; name: string }>;
  authCounts: Map<string, number>;
  reqBodies: Map<string, BodyAcc>;
  resp: Map<number, { calls: number; text?: string; bodies: Map<string, BodyAcc> }>;
  pathExamples: Map<string, string>;
  examplePath?: string;
  exampleQuery?: [string, string][];
}

const STANDARD_HEADER = /^(accept|accept-encoding|accept-language|cache-control|connection|content-length|content-type|cookie|host|origin|pragma|referer|user-agent|upgrade-insecure-requests|dnt|priority|te|if-none-match|if-modified-since|if-match|range|authorization|purpose|x-requested-with|sec-.*|:.*|access-control-.*|x-datadog-.*|x-b3-.*|traceparent|tracestate|sentry-.*|baggage|x-forwarded-.*|x-amzn-.*|x-envoy-.*|cf-.*)$/i;
const CACHE_BUSTERS = new Set(["_", "_t", "_ts", "ts", "cb", "cachebust", "nocache", "timestamp"]);

function bodyAcc(map: Map<string, BodyAcc>, mime: string): BodyAcc {
  let b = map.get(mime);
  if (!b) { b = { count: 0, shape: new Shape(), samples: 0 }; map.set(mime, b); }
  return b;
}

function addBody(acc: BodyAcc, value: unknown, examples: "redacted" | "none") {
  acc.count++;
  if (acc.samples >= MAX_SAMPLES) return;
  acc.samples++;
  acc.shape.add(value);
  if (acc.example === undefined && examples === "redacted") acc.example = redactExample(value);
}

function baseSegments(all: string[][]): number {
  let n = 0;
  const generic = /^(api|v\d+(\.\d+)*|rest|public|internal|backend|service|services)$/i;
  while (all.length > 0 && all.every((s) => s.length > n && s[n] !== PARAM && generic.test(s[n]) && s[n] === all[0][n])) n++;
  return n;
}

const ACTION_WORDS = new Set([
  "login", "logout", "signin", "signup", "register", "refresh", "verify", "search", "upload", "send", "subscribe", "unsubscribe",
  "reset", "confirm", "validate", "query", "execute", "run", "sync", "export", "import", "download", "authenticate", "token", "publish",
]);

function operationId(method: string, templ: string[], used: Set<string>): string {
  const statics = templ.filter((s) => s !== PARAM).map((s) => camel(s)).filter(Boolean);
  const endsWithParam = templ[templ.length - 1] === PARAM;
  const last = statics[statics.length - 1] ?? "";
  const chain = (arr: string[], singularLast: boolean) =>
    arr.map((w, i) => pascal(i === arr.length - 1 && !singularLast ? w : singular(w))).join("");
  const resources = statics.filter((s) => !/^(api|v\d+)$/i.test(s));
  const plural = singular(last) !== last;
  let id: string;
  if ((method === "POST" || method === "GET") && last && !endsWithParam && ACTION_WORDS.has(last.toLowerCase())) {
    // /auth/login → login, /books/{id}/publish → publishBook, /search → search
    const rest = resources.slice(0, -1).filter((s) => !/^(auth|account|session)$/i.test(s));
    id = last + chain(rest, true);
  } else {
    const verb = ({ GET: endsWithParam || !plural ? "get" : "list", POST: "create", PUT: "update", PATCH: "update", DELETE: "delete" } as Record<string, string>)[method] ?? method.toLowerCase();
    // "list" keeps the last word plural (listBooks); everything else names a single thing (getBook, createBook).
    const singularLast = !(verb === "list");
    id = verb + (resources.length ? chain(resources, singularLast) : "Root");
  }
  id = camel(id) || "operation";
  let unique = id, n = 2;
  while (used.has(unique)) unique = `${id}${n++}`;
  used.add(unique);
  return unique;
}

function humanize(id: string): string {
  const w = words(id).map((x) => x.toLowerCase());
  return w.length ? w[0][0].toUpperCase() + w[0].slice(1) + (w.length > 1 ? " " + w.slice(1).join(" ") : "") : id;
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

export function buildModel(har: Har, opts: BuildOptions = {}): ApiModel {
  const examples = opts.examples ?? "redacted";
  const entries = har.log.entries;
  const skipped = { preflight: 0, invalid: 0, failed: 0, tracker: 0, static: 0 };
  const hostCounts = new Map<string, HostInfo>();
  const okEntries: { e: HarEntry; url: URL }[] = [];

  for (const e of entries) {
    const c = classify(e, !!opts.includeAll);
    if (!c.ok) { skipped[c.skip]++; continue; }
    okEntries.push({ e, url: c.url });
    const info = hostCounts.get(c.url.host) ?? { host: c.url.host, origin: c.url.origin, calls: 0 };
    info.calls++;
    hostCounts.set(c.url.host, info);
  }
  const hosts = [...hostCounts.values()].sort((a, b) => b.calls - a.calls || a.host.localeCompare(b.host));
  const chosen = hosts.find((h) => h.host === opts.host) ?? hosts[0];

  const model: ApiModel = {
    host: chosen?.host ?? "", origin: chosen?.origin ?? "", basePath: "", title: chosen ? `${chosen.host} API` : "API",
    endpoints: [], securitySchemes: {}, graphql: [], hosts, examples, warnings: [],
    stats: { entries: entries.length, apiCalls: 0, staticIgnored: skipped.static, trackersIgnored: skipped.tracker, otherIgnored: skipped.preflight + skipped.invalid + skipped.failed, withResponseBodies: 0 },
  };
  if (!chosen) {
    model.warnings.push("No API calls found. The capture may contain only page loads. Try the Network tab with the \"Fetch/XHR\" filter, or turn on \"Include everything that isn't a static file\".");
    return model;
  }

  // 1. Extract every call on the chosen host; split off GraphQL.
  const calls: Call[] = [];
  const gql = new Map<string, Map<string, { kind: string; calls: number }>>();
  for (const { e, url } of okEntries) {
    if (url.host !== chosen.host) continue;
    const c = extract(e, url);
    const ops = graphqlOps(c, url.pathname);
    if (ops) {
      const m = gql.get(url.pathname) ?? new Map();
      for (const o of ops) m.set(o.name, { kind: o.kind, calls: (m.get(o.name)?.calls ?? 0) + 1 });
      gql.set(url.pathname, m);
      continue;
    }
    calls.push(c);
  }
  model.graphql = [...gql].map(([path, m]): GraphqlInfo => ({ path, operations: [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => a.name.localeCompare(b.name)) }));
  model.stats.apiCalls = calls.length;
  model.stats.withResponseBodies = calls.filter((c) => c.respText).length;

  // 2. Template the paths.
  const pathCalls: PathCall[] = calls.map((c) => ({ segs: c.segs, keys: c.respIsJson ? topKeys(c.respJson) : undefined, echo: c.respIsJson ? echoValues(c.respJson) : undefined }));
  const templated = templatePaths(pathCalls);
  const skip = baseSegments(templated);
  if (skip > 0) model.basePath = "/" + templated[0].slice(0, skip).join("/");

  // 3. Accumulate per endpoint.
  const accs = new Map<string, Acc>();
  calls.forEach((c, i) => {
    const templ = templated[i].slice(skip);
    const key = `${c.method} /${templ.join("/")}`;
    let a = accs.get(key);
    if (!a) {
      a = { method: c.method, templ, names: paramNames(templ), calls: 0, query: new Map(), headerSeen: new Map(), authCounts: new Map(), reqBodies: new Map(), resp: new Map(), pathExamples: new Map() };
      accs.set(key, a);
    }
    a.calls++;

    // path param examples + a concrete example path
    const real = c.segs.slice(skip);
    let p = 0;
    templ.forEach((s, j) => { if (s === PARAM) { const name = a!.names[p++]; if (!a!.pathExamples.has(name)) a!.pathExamples.set(name, real[j]); } });
    if (!a.examplePath) {
      a.examplePath = "/" + real.map((s) => encodeURIComponent(s)).join("/");
      a.exampleQuery = c.query.filter(([k]) => !CACHE_BUSTERS.has(k.toLowerCase())).slice(0, 8).map(([k, v]) => [k, redactNamed(k, v)] as [string, string]);
    }

    // query parameters
    const seenQ = new Set<string>();
    for (const [k, v] of c.query) {
      if (seenQ.has(k) || CACHE_BUSTERS.has(k.toLowerCase())) continue;
      seenQ.add(k);
      const q = a.query.get(k) ?? { seen: 0, shape: new Shape() };
      q.seen++;
      if (q.shape.count < MAX_SAMPLES) q.shape.add(typedValue(v));
      if (q.example === undefined && examples === "redacted") q.example = redactNamed(k, v);
      a.query.set(k, q);
    }
    // custom headers
    const seenH = new Set<string>();
    for (const h of c.headers) {
      const lower = h.name.toLowerCase();
      if (STANDARD_HEADER.test(lower) || API_KEY_HEADERS.includes(lower) || seenH.has(lower)) continue;
      seenH.add(lower);
      const e = a.headerSeen.get(lower) ?? { seen: 0, name: h.name };
      e.seen++;
      a.headerSeen.set(lower, e);
    }
    // auth
    for (const s of new Set(detectAuth(c, model.securitySchemes))) a.authCounts.set(s, (a.authCounts.get(s) ?? 0) + 1);

    // request body
    if (c.reqMime && /json/.test(c.reqMime) && c.reqJson !== undefined) addBody(bodyAcc(a.reqBodies, c.reqMime), c.reqJson, examples);
    else if (/x-www-form-urlencoded/.test(c.reqMime) && (c.reqText || c.reqParams)) {
      const pairs = c.reqParams?.length ? c.reqParams.map((x) => [x.name, x.value ?? ""] as [string, string]) : [...new URLSearchParams(c.reqText ?? "").entries()];
      const obj = new Map(pairs.map(([k, v]) => [k, typedValue(v)] as const));
      const acc = bodyAcc(a.reqBodies, "application/x-www-form-urlencoded");
      addBody(acc, Object.fromEntries(obj), examples);
    } else if (/multipart\/form-data/.test(c.reqMime) && c.reqParams?.length) {
      const acc = bodyAcc(a.reqBodies, "multipart/form-data");
      const obj: Record<string, unknown> = {};
      for (const f of c.reqParams) {
        if (typeof f?.name !== "string") continue;
        obj[f.name] = f.fileName ? "(file)" : f.value ?? "";
        if (f.fileName) acc.shape.binary.add(f.name);
      }
      addBody(acc, obj, examples);
    } else if (c.reqMime) bodyAcc(a.reqBodies, c.reqMime).count++;

    // response
    const r = a.resp.get(c.status) ?? { calls: 0, text: c.statusText, bodies: new Map() };
    r.calls++;
    a.resp.set(c.status, r);
    if (c.respIsJson) addBody(bodyAcc(r.bodies, c.respMime || "application/json"), c.respJson, examples);
    else if (c.respMime && c.status !== 204 && c.respText !== undefined) bodyAcc(r.bodies, c.respMime).count++;
  });

  // 4. Finalise endpoints.
  const usedIds = new Set<string>();
  const methodOrder = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const list = [...accs.values()].sort((x, y) => {
    const px = "/" + x.templ.join("/"), py = "/" + y.templ.join("/");
    return px.localeCompare(py) || (methodOrder.indexOf(x.method) + 1 || 99) - (methodOrder.indexOf(y.method) + 1 || 99) || x.method.localeCompare(y.method);
  });

  const toBodies = (m: Map<string, BodyAcc>): BodyInfo[] =>
    [...m].sort((a, b) => b[1].count - a[1].count).map(([mime, b]) => ({
      mime, samples: b.count, ...(b.shape.count > 0 ? { schema: b.shape.toSchema() } : {}), ...(b.example !== undefined ? { example: b.example } : {}),
    }));

  for (const a of list) {
    let p = 0;
    // Static segments are re-encoded so a decoded "{" or newline can never look like a parameter or break a line.
    const tpl = "/" + a.templ.map((s) => (s === PARAM ? `{${a.names[p++]}}` : encodeURIComponent(s))).join("/");

    const params: Param[] = [];
    for (const name of a.names) {
      const ex = a.pathExamples.get(name) ?? "";
      const numeric = /^\d+$/.test(ex);
      params.push({
        name, in: "path", required: true,
        schema: numeric ? { type: "integer" } : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ex) ? { type: "string", format: "uuid" } : { type: "string" },
        ...(ex && examples === "redacted" ? { example: redactNamed(name, ex) } : {}),
      });
    }
    for (const [name, q] of [...a.query].sort((x, y) => x[0].localeCompare(y[0]))) {
      params.push({ name, in: "query", required: q.seen === a.calls, schema: q.shape.toSchema(), ...(q.example !== undefined ? { example: q.example } : {}) });
    }
    for (const h of [...a.headerSeen.values()].filter((x) => x.seen / a.calls >= 0.5).sort((x, y) => x.name.localeCompare(y.name)).slice(0, 8)) {
      params.push({ name: h.name, in: "header", required: false, schema: { type: "string" } });
    }

    const id = operationId(a.method, a.templ, usedIds);
    const first = a.templ.find((s) => s !== PARAM);
    const responses: ResponseInfo[] = [...a.resp].sort((x, y) => x[0] - y[0]).map(([status, r]) => ({
      status, calls: r.calls, description: STATUS_TEXT[status] ?? r.text ?? "Response", bodies: toBodies(r.bodies),
    }));
    const ep: Endpoint = {
      method: a.method, path: tpl, operationId: id, summary: humanize(id), tag: first ? pascal(first) : "Root", calls: a.calls,
      params, requestBodies: toBodies(a.reqBodies), responses,
      auth: [...a.authCounts].filter(([, n]) => n / a.calls >= 0.5).map(([k]) => k).sort(),
      examplePath: a.examplePath ?? tpl, exampleQuery: a.exampleQuery ?? [],
    };
    model.endpoints.push(ep);
  }

  // 5. Warnings.
  if (model.stats.apiCalls > 0 && model.stats.withResponseBodies === 0) {
    model.warnings.push("This capture has no response bodies, so response schemas are empty. In Chrome use \"Save all as HAR with content\" (not \"Copy as HAR\").");
  }
  const single = model.endpoints.filter((e) => e.calls === 1).length;
  if (single > 0 && model.endpoints.length > 0) {
    model.warnings.push(`${single} of ${model.endpoints.length} endpoints were seen only once, so their schemas come from a single sample (every field looks required).`);
  }
  if (model.graphql.length) model.warnings.push("GraphQL calls were found. They're listed separately: OpenAPI can't describe them, so they are not part of the generated spec or client.");
  if (model.stats.apiCalls === 0 && model.graphql.length === 0) model.warnings.push("No API calls on this host.");
  return model;
}

export function hasSensitiveInputs(har: Har): boolean {
  for (const e of har.log.entries.slice(0, 2000)) {
    for (const h of e.request?.headers ?? []) if (/^(authorization|cookie|x-api-key)$/i.test(h?.name ?? "") && h.value) return true;
  }
  return false;
}

