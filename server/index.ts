import express, { type Request, type Response, type NextFunction } from "express";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getRepo, getRecent, clearRecent, openRepo, safePath, HttpError, MAX_TEXT_BYTES, DATA_DIR } from "./repo.ts";
import { languages } from "./tools/languages.ts";
import { stack } from "./tools/stack.ts";
import { envMap } from "./tools/env.ts";
import { setupDoctor } from "./tools/setup.ts";
import { search } from "./tools/search.ts";
import { dependencyGraph, dependentsOf } from "./tools/graph.ts";
import { blastRadius, changedFiles } from "./tools/blast.ts";
import { hotspots } from "./tools/hotspots.ts";
import { testGaps } from "./tools/testgaps.ts";
import { trustCheck } from "./tools/trust.ts";
import { contributionFinder, contributorSetup, contributingDoc } from "./tools/contribute.ts";
import { whoToAsk } from "./tools/whoask.ts";
import { matchIssue } from "./tools/issuematch.ts";
import { reviewPack } from "./tools/prreview.ts";
import { coChange, coChangeFor } from "./tools/cochange.ts";
import { ownership, blameFile } from "./tools/ownership.ts";
import { deadCode } from "./tools/deadcode.ts";
import { archDiff, refs, WORKTREE } from "./tools/archdiff.ts";
import { apiRoutes } from "./tools/routes.ts";
import { scanSecrets } from "./tools/secrets.ts";
import { scanVulns, vulnStatus, type VulnMode } from "./tools/vulns.ts";
import { mcpConfig, mcpSelfTest } from "./tools/mcpinfo.ts";
import { buildContextPack, type PackMode, type PackFormat } from "./tools/contextpack.ts";
import { generateDocs } from "./tools/docsgen.ts";
import { architectureDiagram } from "./tools/archdiagram.ts";
import { searchSymbols } from "./tools/symbols.ts";
import { dataModel } from "./tools/datamodel.ts";
import { codebaseTour, toCodeTour } from "./tools/tour.ts";
import { goodFirstFiles } from "./tools/firstfiles.ts";
import { docsDrift } from "./tools/docsdrift.ts";
import { buildReport, REPORT_SECTIONS, type ReportSection } from "./tools/report.ts";
import { WINDOWS, type Window } from "./tools/gitlog.ts";
import { localOnly, requireJson, securityHeaders } from "./security.ts";
import { CONFIG } from "./config.ts";
import { sessionMiddleware, setSessionRepo, sessionCount } from "./session.ts";
import { hostedStats, type Repo } from "./repo.ts";
import rateLimit from "express-rate-limit";

// Local: 127.0.0.1 only. Hosted: REPOMIND_HOST (default 0.0.0.0) behind a reverse proxy.
const { port: PORT, host: HOST } = CONFIG;

export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", CONFIG.trustProxy ? 1 : false);
app.get("/healthz", (_req, res) => { res.json({ ok: true, mode: CONFIG.mode }); });
app.use(localOnly); // before anything else, including static files
app.use(securityHeaders);
app.use("/api", requireJson);
app.use(express.json({ limit: "64kb" }));

// Hosted: rate limits per client IP, and one session per visitor.
const limiter = (windowMs: number, limit: number, message: string) =>
  rateLimit({ windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false, message: { error: message } });
if (CONFIG.hosted) {
  app.use("/api", limiter(10 * 60_000, CONFIG.rate.apiPer10Min, "Too many requests. Please slow down for a few minutes."));
  app.use("/api/repo/open", limiter(60 * 60_000, CONFIG.rate.openPerHour, "You've opened a lot of repositories this hour. Try again later, or run RepoMind locally."));
  for (const heavy of ["/api/tools/report", "/api/tools/contextpack", "/api/tools/archdiff", "/api/tools/vulns", "/api/tools/secrets", "/api/tools/contribute/issue", "/api/tools/contribute/tasks", "/api/tools/review"]) {
    app.use(heavy, limiter(10 * 60_000, CONFIG.rate.heavyPer10Min, "This tool is busy. Try again in a few minutes."));
  }
}
app.use(sessionMiddleware);

/** Features that only make sense on your own computer. */
const localOnlyFeature = (what: string) => () => {
  if (CONFIG.hosted) throw new HttpError(403, `${what} runs on your own computer. Install RepoMind locally to use it.`);
};

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req).then((data) => res.json(data), next);

const runWithRepoInfo = (r: Repo) => ({ name: r.name, root: CONFIG.hosted ? r.name : r.root, source: r.source ?? r.root, isGit: r.isGit, fileCount: r.files.length, openedAt: r.openedAt, truncated: r.truncated });
const repoInfo = () => {
  const r = getRepo();
  // Hosted: don't reveal server paths; the repo's name is enough.
  return { name: r.name, root: CONFIG.hosted ? r.name : r.root, source: r.source ?? r.root, isGit: r.isGit, fileCount: r.files.length, openedAt: r.openedAt, truncated: r.truncated };
};

app.get("/api/repo", wrap(async () => { try { return repoInfo(); } catch { return null; } }));
app.post("/api/repo/open", wrap(async (req) => {
  const repo = await openRepo(String(req.body?.input ?? ""));
  if (CONFIG.hosted) setSessionRepo(req, repo);
  return runWithRepoInfo(repo);
}));
app.get("/api/recent", wrap(async () => (CONFIG.hosted ? [] : getRecent())));
app.delete("/api/recent", wrap(async () => { localOnlyFeature("The recent-repositories list")(); await clearRecent(); return { ok: true }; }));
app.get("/api/info", wrap(async () => ({
  mode: CONFIG.mode, version: CONFIG.version,
  dataDir: CONFIG.hosted ? null : DATA_DIR,
  gitHosts: CONFIG.gitHosts, maxRepoMb: CONFIG.maxRepoMb,
  ...(CONFIG.hosted ? { stats: { sessions: sessionCount(), ...hostedStats() } } : {}),
})));

app.get("/api/files", wrap(async () => ({ files: getRepo().files })));
app.get("/api/file", wrap(async (req) => {
  const abs = await safePath(String(req.query.path ?? ""));
  const stat = await fs.stat(abs);
  if (stat.size > MAX_TEXT_BYTES) return { path: req.query.path, tooLarge: true, size: stat.size };
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) return { path: req.query.path, binary: true, size: stat.size };
  return { path: req.query.path, content: buf.toString("utf8"), size: stat.size };
}));

app.get("/api/tools/overview", wrap(async () => ({ repo: repoInfo(), ...(await languages()), ...(await stack()) })));
app.get("/api/tools/stack", wrap(async () => stack()));
app.get("/api/tools/env", wrap(async () => envMap()));
app.get("/api/tools/setup", wrap(async () => setupDoctor()));
app.get("/api/tools/search", wrap(async (req) =>
  search(String(req.query.q ?? ""), { regex: req.query.regex === "1", caseSensitive: req.query.case === "1" })));

app.get("/api/tools/graph", wrap(async () => {
  const g = await dependencyGraph();
  return { ...g, edges: g.edges.length <= 20_000 ? g.edges : g.edges.slice(0, 20_000), truncatedEdges: g.edges.length > 20_000 };
}));
app.get("/api/tools/graph/file", wrap(async (req) => {
  const g = await dependencyGraph();
  const file = String(req.query.path ?? "");
  if (!g.nodes.some((n) => n.id === file)) throw new HttpError(404, "That file is not part of the dependency graph.");
  return {
    file,
    imports: g.edges.filter((e) => e.from === file).map((e) => ({ id: e.to, line: e.line })),
    importedBy: g.edges.filter((e) => e.to === file).map((e) => ({ id: e.from, line: e.line })),
    dependents: dependentsOf(g, file),
    inCycle: g.cycles.find((c) => c.includes(file)) ?? null,
  };
}));

app.get("/api/tools/blast", wrap(async (req) => {
  const raw = req.query.path;
  const files = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).filter(Boolean);
  if (!files.length) throw new HttpError(400, "Pick at least one file.");
  if (files.length > 200) throw new HttpError(400, "Too many files (max 200).");
  return blastRadius(files);
}));
app.get("/api/tools/blast/changes", wrap(async () => {
  const files = await changedFiles();
  return { files, result: files.length ? await blastRadius(files.slice(0, 200)) : null };
}));

const windowParam = (req: Request): Window => {
  const w = String(req.query.window ?? "1y");
  if (!WINDOWS.includes(w as Window)) throw new HttpError(400, "window must be 90d, 1y or all.");
  return w as Window;
};
app.get("/api/tools/hotspots", wrap(async (req) => hotspots(windowParam(req))));
app.get("/api/tools/testgaps", wrap(async (req) => testGaps(windowParam(req))));
app.get("/api/tools/trust", wrap(async () => trustCheck()));
app.get("/api/tools/review", wrap(async (req) => reviewPack(req.query.base ? String(req.query.base) : undefined)));
app.get("/api/tools/contribute/tasks", wrap(async () => contributionFinder()));
app.get("/api/tools/contribute/setup", wrap(async () => contributorSetup()));
app.get("/api/tools/contribute/doc", wrap(async () => contributingDoc()));
app.get("/api/tools/contribute/who", wrap(async (req) => whoToAsk(String(req.query.path ?? ""))));
// POST: the issue text is too long for a URL, and it should not end up in server logs.
app.post("/api/tools/contribute/issue", wrap(async (req) => matchIssue(String(req.body?.text ?? ""))));
app.get("/api/tools/cochange", wrap(async (req) => coChange(windowParam(req))));
app.get("/api/tools/cochange/file", wrap(async (req) => coChangeFor(String(req.query.path ?? ""), windowParam(req))));

app.get("/api/tools/ownership", wrap(async () => ownership()));
app.get("/api/tools/ownership/blame", wrap(async (req) => blameFile(String(req.query.path ?? ""))));

app.get("/api/tools/deadcode", wrap(async () => deadCode()));

app.get("/api/tools/archdiff/refs", wrap(async () => refs()));
app.get("/api/tools/archdiff", wrap(async (req) =>
  archDiff(String(req.query.base ?? "HEAD"), String(req.query.head ?? WORKTREE))));

app.get("/api/tools/routes", wrap(async () => apiRoutes()));

app.get("/api/tools/secrets", wrap(async (req) => {
  const mode = String(req.query.mode ?? "files");
  if (mode !== "files" && mode !== "history") throw new HttpError(400, "mode must be files or history.");
  return scanSecrets(mode);
}));
app.get("/api/tools/vulns/status", wrap(async () => vulnStatus()));
// POST + JSON body: "download" and "online" use the network, so they must not be triggerable cross-site.
app.post("/api/tools/vulns/scan", wrap(async (req) => {
  const mode = String(req.body?.mode ?? "offline") as VulnMode;
  if (!["offline", "download", "online"].includes(mode)) throw new HttpError(400, "mode must be offline, download or online.");
  // Hosted: the server's administrator manages the offline database; visitors can't trigger downloads.
  if (CONFIG.hosted && mode !== "offline") throw new HttpError(403, "On the web version, vulnerability checks use the server's offline database only.");
  if (CONFIG.hosted) {
    // The server fetches the public database itself the first time an ecosystem is seen.
    const r = await scanVulns("offline");
    return r.needsDownload && CONFIG.osvAutoDownload ? scanVulns("download") : r;
  }
  return scanVulns(mode);
}));

app.get("/api/tools/mcp/config", wrap(async () => { localOnlyFeature("The MCP server")(); return mcpConfig(); }));
app.post("/api/tools/mcp/selftest", wrap(async () => { localOnlyFeature("The MCP server")(); return mcpSelfTest(); }));

app.post("/api/tools/contextpack", wrap(async (req) => {
  const b = req.body ?? {};
  const mode = String(b.mode ?? "key") as PackMode;
  const format = String(b.format ?? "markdown") as PackFormat;
  if (!["key", "focus", "all"].includes(mode)) throw new HttpError(400, "mode must be key, focus or all.");
  if (!["markdown", "xml"].includes(format)) throw new HttpError(400, "format must be markdown or xml.");
  const focus = Array.isArray(b.focus) ? b.focus.map(String).slice(0, 100) : [];
  if (mode === "focus" && !focus.length) throw new HttpError(400, "Pick at least one file to focus on.");
  return buildContextPack({ mode, format, focus, budget: Number(b.budget) || 32_000, includeTests: Boolean(b.includeTests) });
}));

app.get("/api/tools/docs", wrap(async () => generateDocs()));

app.get("/api/tools/architecture", wrap(async () => architectureDiagram()));
app.get("/api/tools/symbols", wrap(async (req) => searchSymbols(String(req.query.q ?? ""), {
  kind: req.query.kind ? String(req.query.kind) : undefined, exportedOnly: req.query.exported === "1", limit: Number(req.query.limit) || 300,
})));

app.get("/api/tools/datamodel", wrap(async () => dataModel()));
app.get("/api/tools/tour", wrap(async () => {
  const t = await codebaseTour();
  return { ...t, codetour: toCodeTour(t.generatedFor, t.steps) };
}));

app.get("/api/tools/first-files", wrap(async () => goodFirstFiles()));
app.get("/api/tools/docs-drift", wrap(async () => docsDrift()));

app.post("/api/tools/report", wrap(async (req) => {
  const asked: unknown[] = Array.isArray(req.body?.sections) ? req.body.sections : [...REPORT_SECTIONS];
  const sections = asked.map(String).filter((s): s is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(s));
  return buildReport(sections);
}));

app.use("/api", (_req, res) => res.status(404).json({ error: "Unknown API route." }));

// In production, serve the built UI.
if (process.env.NODE_ENV === "production") {
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
  app.use(express.static(dist));
  app.get("/{*splat}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

// Anything not matched above gets a JSON 404 that keeps the security headers (Express's default
// 404 page replaces them with its own minimal CSP).
app.use((_req, res) => res.status(404).json({ error: "Not found." }));

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  // Express/body-parser errors carry their own 4xx status (413 too large, 400 bad JSON).
  const parserStatus = Number(err?.status ?? err?.statusCode);
  const status = err instanceof HttpError ? err.status
    : err?.code === "ENOENT" ? 404
    : parserStatus >= 400 && parserStatus < 500 ? parserStatus
    : 500;
  if (status === 500) console.error(err);
  // Never echo internal error details for unexpected failures.
  // Filesystem errors carry absolute server paths in their message, so they get a fixed text.
  const message = status === 500 ? "Unexpected server error." : err?.code === "ENOENT" ? "Not found." : err?.message ?? "Bad request";
  res.status(status).json({ error: message });
});

if (process.env.NODE_ENV !== "test") app.listen(PORT, HOST, async () => {
  console.log(`RepoMind ${CONFIG.mode} server on http://${HOST}:${PORT}`);
  if (CONFIG.hosted) {
    if (!CONFIG.publicHosts.length) console.warn("WARNING: REPOMIND_PUBLIC_HOSTS is not set, so any Host header is accepted. Set it to your domain.");
    return; // hosted: nothing to reopen
  }
  // Reopen the last local repo so a restart doesn't lose your place. Git URLs are skipped (no network on startup).
  const last = (await getRecent())[0];
  if (last && !/^(https?:\/\/|git@)/.test(last.input)) await openRepo(last.input).catch(() => {});
});
