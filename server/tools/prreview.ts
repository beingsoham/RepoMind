// PR Review Pack: one report for "what is in this change, and where should a reviewer look?".
// Compares the checked-out code (HEAD plus uncommitted work) with a base branch, then combines what RepoMind
// already knows: blast radius, untested files, secrets in the added lines, new dependencies, hotspots and reviewers.
// Reads git and files only. The change under review is never executed. Signals, not verdicts.
import { getRepo, run, readText, HttpError, isTextCandidate } from "../repo.ts";
import { resolveRef } from "./archdiff.ts";
import { blastRadius, isTestFile, type BlastResult } from "./blast.ts";
import { testGaps } from "./testgaps.ts";
import { hotspots } from "./hotspots.ts";
import { ownership } from "./ownership.ts";
import { loadCodeowners, ownersFor } from "./whoask.ts";
import { BUILTIN_RULES } from "./secrets.ts";
import { lookalikeOf, NPM_POPULAR, PYPI_POPULAR } from "./trust-data.ts";
import { languageOf } from "./languages.ts";

export type Level = "high" | "medium" | "low";
export type Severity = "high" | "medium" | "low" | "info";
export interface ChangedFile { path: string; status: "A" | "M" | "D" | "R"; oldPath?: string; added: number; removed: number; kind: "code" | "test" | "docs" | "config" | "other"; binary: boolean }
export interface Signal { id: string; severity: Severity; title: string; why: string; files: string[]; more: number }
export interface DepChange { ecosystem: "npm" | "pypi"; name: string; change: "added" | "removed" | "changed"; from?: string; to?: string; dev: boolean; manifest: string; flags: string[] }
export interface SecretHit { rule: string; description: string; file: string; line: number; confidence: "high" | "low" }
export interface ReviewPack {
  base: { ref: string; label: string; sha: string };
  head: { sha: string; branch: string; uncommitted: number };
  level: Level;
  headline: string;
  summary: { files: number; added: number; removed: number; code: number; tests: number; docs: number; config: number; other: number; deleted: number; renamed: number; truncated: boolean };
  files: ChangedFile[];
  areas: { dir: string; files: number; added: number; removed: number }[];
  signals: Signal[];
  blast: { risk: Level; affected: number; tests: string[]; testCommand: string | null; reasons: string[]; notInChange: { id: string; with: string; confidence: number }[] } | null;
  tests: { changed: number; sourceChanged: number; untested: { path: string; coverage: "none" | "indirect"; level: Level }[] };
  secrets: SecretHit[];
  deps: DepChange[];
  hotspots: { path: string; commits: number }[];
  reviewers: { codeowners: { owner: string; files: number }[]; people: { name: string; files: number; share: number }[]; authors: string[] };
  checklist: string[];
  notes: string[];
  markdown: string;
}

const MAX_FILES = 2000;
const MAX_DIFF_BYTES = 32 * 1024 * 1024;
const GIT = { maxBuffer: MAX_DIFF_BYTES, timeout: 60_000 } as const;
export const MARKER = "<!-- repomind-review -->";

const SENSITIVE = /(^|\/)(auth|authn|authz|login|logout|session|sessions|password|passwords|oauth|jwt|token|tokens|crypto|encryption|payments?|billing|checkout|security|permissions?|acl|rbac|admin|secrets?)([./_-]|$)/i;
const MIGRATION = /(^|\/)(migrations?|alembic|prisma\/migrations|db\/migrate)\/|\.sql$/i;
const CI_BUILD = /(^|\/)(\.github\/(workflows|actions)\/|\.gitlab-ci\.ya?ml$|\.circleci\/|Jenkinsfile$|Dockerfile[^/]*$|docker-compose[^/]*\.ya?ml$|Makefile$|\.husky\/|azure-pipelines\.ya?ml$)/i;
const LOCKFILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/i;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|Gemfile|composer\.json|Pipfile)$/i;
const ENV_FILE = /(^|\/)\.env(\.[\w-]+)?$/;
const ENV_EXAMPLE = /\.(example|sample|template|dist|defaults)$/;
const DOC = /\.(md|mdx|rst|txt|adoc)$|(^|\/)docs?\//i;
const CONFIG = /\.(json|ya?ml|toml|ini|cfg|conf)$|(^|\/)\.[\w.-]+rc(\.[\w]+)?$/i;
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"];
const GENERIC_SECRET = /\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i;
const PLACEHOLDER = /(example|placeholder|changeme|your[_-]|xxx|<[^>]+>|\$\{|process\.env|os\.environ|dummy|test|fake|redacted|\*{3})/i;

const kindOf = (p: string): ChangedFile["kind"] =>
  isTestFile(p) ? "test" : DOC.test(p) ? "docs" : CONFIG.test(p) ? "config" : languageOf(p) ? "code" : "other";

async function git(args: string[], opts: Partial<typeof GIT> = {}) {
  return (await run("git", ["-C", getRepo().root, "-c", "core.quotePath=false", ...args], { ...GIT, ...opts })).stdout;
}

/** origin's default branch, else main, master or develop. */
export async function defaultBase(): Promise<string | null> {
  const head = (await git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).catch(() => "")).trim();
  const candidates = [head, "origin/main", "main", "origin/master", "master", "origin/develop", "develop"].filter(Boolean);
  const current = (await git(["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  for (const c of candidates) {
    if (c === current) continue;
    try { await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${c}^{commit}`]); return c; } catch { /* try the next */ }
  }
  return null;
}

// ---------- parsing git output ----------
export function parseNameStatus(z: string): { status: ChangedFile["status"]; path: string; oldPath?: string }[] {
  const t = z.split("\0");
  const out: { status: ChangedFile["status"]; path: string; oldPath?: string }[] = [];
  for (let i = 0; i < t.length; i++) {
    const s = t[i];
    if (!s) continue;
    const c = s[0];
    if (c === "R" || c === "C") { out.push({ status: c === "R" ? "R" : "A", oldPath: t[i + 1], path: t[i + 2] }); i += 2; }
    else { out.push({ status: c === "A" ? "A" : c === "D" ? "D" : "M", path: t[i + 1] }); i += 1; }
  }
  return out.filter((e) => e.path);
}

export function parseNumstat(z: string): Map<string, { added: number; removed: number; binary: boolean }> {
  const t = z.split("\0");
  const out = new Map<string, { added: number; removed: number; binary: boolean }>();
  for (let i = 0; i < t.length; i++) {
    const m = t[i].match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/);
    if (!m) continue;
    let p = m[3];
    if (p === "") { p = t[i + 2] ?? ""; i += 2; }
    if (p) out.set(p, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]), binary: m[1] === "-" });
  }
  return out;
}

/** Added lines per file from a zero-context diff: [file, line number, text]. */
export function parseAddedLines(diff: string): { file: string; line: number; text: string }[] {
  const out: { file: string; line: number; text: string }[] = [];
  let file: string | null = null, line = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) { const m = l.match(/^\+\+\+ b\/(.+)$/); file = m ? m[1] : null; continue; }
    if (l.startsWith("--- ") || l.startsWith("diff --git")) continue;
    const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { line = Number(h[1]); continue; }
    if (l.startsWith("+") && file) { out.push({ file, line, text: l.slice(1) }); line++; }
  }
  return out;
}

// ---------- dependencies ----------
const pyNames = (text: string) => {
  const m = new Map<string, string>();
  for (const l of text.split("\n")) {
    const t = l.trim();
    if (!t || t.startsWith("#") || t.startsWith("-")) continue;
    const x = t.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*([<>=!~]=?[^;#\s]*)?/);
    if (x) m.set(x[1], x[2] ?? "");
  }
  return m;
};

function depFlags(name: string, spec: string, eco: "npm" | "pypi"): string[] {
  const flags: string[] = [];
  const like = lookalikeOf(name, eco === "npm" ? NPM_POPULAR : PYPI_POPULAR, eco === "pypi");
  if (like) flags.push(`name looks like "${like}": check it on the registry`);
  if (/^(git\+|github:|gitlab:|bitbucket:|https?:|file:|link:|ssh:)/i.test(spec)) flags.push("installed from a URL or git, not the registry");
  else if (spec === "*" || spec === "latest" || spec === "") flags.push("no version pinned");
  return flags;
}

async function baseText(sha: string, p: string) {
  try { return await git(["show", `${sha}:${p}`], { maxBuffer: 4 * 1024 * 1024 }); } catch { return null; }
}

async function dependencyChanges(base: string, files: ChangedFile[]): Promise<{ deps: DepChange[]; scripts: { manifest: string; name: string; command: string }[]; unreadable: number }> {
  const deps: DepChange[] = [], scripts: { manifest: string; name: string; command: string }[] = [];
  let unreadable = 0;
  for (const f of files.filter((x) => MANIFEST.test(x.path) && x.status !== "D").slice(0, 12)) {
    const before = f.status === "A" ? null : await baseText(base, f.oldPath ?? f.path);
    const after = await readText(f.path);
    if (after === null) { unreadable++; continue; }
    if (/package\.json$/.test(f.path)) {
      let b: any = {}, a: any = {};
      try { b = before ? JSON.parse(before) : {}; a = JSON.parse(after); } catch { unreadable++; continue; }
      for (const sec of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
        const bd = (b[sec] && typeof b[sec] === "object" ? b[sec] : {}) as Record<string, string>;
        const ad = (a[sec] && typeof a[sec] === "object" ? a[sec] : {}) as Record<string, string>;
        for (const [n, v] of Object.entries(ad)) {
          if (!(n in bd)) deps.push({ ecosystem: "npm", name: n, change: "added", to: String(v), dev: sec === "devDependencies", manifest: f.path, flags: depFlags(n, String(v), "npm") });
          else if (bd[n] !== v) deps.push({ ecosystem: "npm", name: n, change: "changed", from: String(bd[n]), to: String(v), dev: sec === "devDependencies", manifest: f.path, flags: depFlags(n, String(v), "npm").filter((x) => !/looks like/.test(x)) });
        }
        for (const n of Object.keys(bd)) if (!(n in ad)) deps.push({ ecosystem: "npm", name: n, change: "removed", from: String(bd[n]), dev: sec === "devDependencies", manifest: f.path, flags: [] });
      }
      const bs = (b.scripts && typeof b.scripts === "object" ? b.scripts : {}) as Record<string, string>;
      const as = (a.scripts && typeof a.scripts === "object" ? a.scripts : {}) as Record<string, string>;
      for (const s of INSTALL_SCRIPTS) if (typeof as[s] === "string" && as[s] !== bs[s]) scripts.push({ manifest: f.path, name: s, command: as[s].slice(0, 200) });
    } else if (/requirements[^/]*\.txt$/.test(f.path)) {
      const b = pyNames(before ?? ""), a = pyNames(after);
      for (const [n, v] of a) {
        if (!b.has(n)) deps.push({ ecosystem: "pypi", name: n, change: "added", to: v, dev: /dev|test/i.test(f.path), manifest: f.path, flags: depFlags(n, v, "pypi") });
        else if (b.get(n) !== v) deps.push({ ecosystem: "pypi", name: n, change: "changed", from: b.get(n), to: v, dev: /dev|test/i.test(f.path), manifest: f.path, flags: [] });
      }
      for (const [n, v] of b) if (!a.has(n)) deps.push({ ecosystem: "pypi", name: n, change: "removed", from: v, dev: false, manifest: f.path, flags: [] });
    }
  }
  // Moving a package between dependencies and devDependencies is not a new package.
  const key = (d: DepChange) => `${d.manifest}\0${d.name}`;
  const gone = new Set(deps.filter((d) => d.change === "removed").map(key));
  const moved = new Set(deps.filter((d) => d.change === "added" && gone.has(key(d))).map(key));
  return { deps: deps.filter((d) => !moved.has(key(d))).slice(0, 80), scripts, unreadable };
}

// ---------- the review ----------
const mdCode = (s: string) => "`" + String(s).replace(/[`\r\n]+/g, " ").slice(0, 160) + "`";
const mdText = (s: string) => String(s).replace(/[\r\n]+/g, " ").replace(/[|<>@`*_[\]]/g, (c) => "\\" + c).slice(0, 160);

export async function reviewPack(baseInput?: string): Promise<ReviewPack> {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "The review pack needs a git repository.");
  const notes: string[] = [];
  const baseRef = (baseInput ?? "").trim() || (await defaultBase());
  if (!baseRef) throw new HttpError(400, "Couldn't find a main branch to compare with. Pick one as the base.");
  const resolved = await resolveRef(baseRef);
  let headSha: string;
  try { headSha = (await git(["rev-parse", "--verify", "HEAD"])).trim(); } catch { throw new HttpError(400, "This repository has no commits yet."); }
  const mergeBase = (await git(["merge-base", resolved.sha, headSha]).catch(() => "")).trim() || resolved.sha;
  if (mergeBase === resolved.sha && resolved.sha !== headSha && !(await git(["merge-base", "--is-ancestor", resolved.sha, headSha]).then(() => true, () => false))) notes.push("The base and this checkout share no history, so the comparison may include a lot.");
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD")).trim();

  // Changed files: committed since the merge base, plus uncommitted and untracked work.
  const [nameStatus, numstat, untrackedZ, summary] = await Promise.all([
    git(["diff", "-M", "--name-status", "-z", "--no-ext-diff", mergeBase, "--"]),
    git(["diff", "-M", "--numstat", "-z", "--no-ext-diff", mergeBase, "--"]),
    git(["ls-files", "--others", "--exclude-standard", "-z"]),
    git(["diff", "-M", "--summary", "--no-ext-diff", mergeBase, "--"]),
  ]);
  const stats = parseNumstat(numstat);
  const entries = parseNameStatus(nameStatus);
  const files: ChangedFile[] = [];
  let truncated = false;
  for (const e of entries) {
    if (files.length >= MAX_FILES) { truncated = true; break; }
    const s = stats.get(e.path) ?? { added: 0, removed: 0, binary: false };
    files.push({ path: e.path, status: e.status, oldPath: e.oldPath, added: s.added, removed: s.removed, kind: kindOf(e.path), binary: s.binary });
  }
  const known = new Set(files.map((f) => f.path));
  const untracked = untrackedZ.split("\0").filter((p) => p && !known.has(p));
  const addedFromUntracked: { file: string; line: number; text: string }[] = [];
  for (const p of untracked) {
    if (files.length >= MAX_FILES) { truncated = true; break; }
    const entry = repo.files.find((f) => f.path === p);
    const text = entry && isTextCandidate(entry) ? await readText(p) : null;
    const lines = text ? text.split("\n") : [];
    if (text) lines.forEach((t, i) => addedFromUntracked.push({ file: p, line: i + 1, text: t }));
    files.push({ path: p, status: "A", added: lines.length, removed: 0, kind: kindOf(p), binary: !text && Boolean(entry) });
  }
  const uncommitted = Number(((await git(["status", "--porcelain=v1", "--untracked-files=all"]).catch(() => "")).match(/\n/g) ?? []).length);
  if (truncated) notes.push(`Only the first ${MAX_FILES.toLocaleString("en-US")} changed files were analysed.`);

  const sum = { files: files.length, added: 0, removed: 0, code: 0, tests: 0, docs: 0, config: 0, other: 0, deleted: 0, renamed: 0, truncated };
  for (const f of files) {
    sum.added += f.added; sum.removed += f.removed;
    if (f.status === "D") sum.deleted++;
    if (f.status === "R") sum.renamed++;
    sum[f.kind === "test" ? "tests" : f.kind]++;
  }
  const live = files.filter((f) => f.status !== "D");
  const changedSet = new Set(files.map((f) => f.path));
  const livePaths = live.map((f) => f.path);

  const areaMap = new Map<string, { files: number; added: number; removed: number }>();
  for (const f of files) {
    const parts = f.path.split("/");
    const dir = parts.length === 1 ? "(root)" : parts.length > 2 && ["src", "app", "lib", "packages", "apps", "web", "server"].includes(parts[0]) ? `${parts[0]}/${parts[1]}` : parts[0];
    const a = areaMap.get(dir) ?? { files: 0, added: 0, removed: 0 };
    a.files++; a.added += f.added; a.removed += f.removed; areaMap.set(dir, a);
  }
  const areas = [...areaMap.entries()].map(([dir, v]) => ({ dir, ...v })).sort((a, b) => b.files - a.files || a.dir.localeCompare(b.dir)).slice(0, 12);

  // Secrets in the added lines (values are never returned).
  const secrets: SecretHit[] = [];
  try {
    const diff = await git(["diff", "-U0", "--no-ext-diff", "--no-color", "--no-renames", mergeBase, "--"]);
    for (const a of [...parseAddedLines(diff), ...addedFromUntracked]) {
      if (a.text.length > 2000 || secrets.length >= 50) continue;
      let hit = false;
      for (const r of BUILTIN_RULES) if (r.re.test(a.text)) { secrets.push({ rule: r.id, description: r.description, file: a.file, line: a.line, confidence: "high" }); hit = true; break; }
      if (!hit && GENERIC_SECRET.test(a.text) && !PLACEHOLDER.test(a.text)) secrets.push({ rule: "generic-secret", description: "A password, key or token assigned a literal value", file: a.file, line: a.line, confidence: "low" });
    }
  } catch { notes.push("Couldn't read the diff to look for secrets."); }
  for (const f of live) if (ENV_FILE.test(f.path) && !ENV_EXAMPLE.test(f.path) && !secrets.some((s) => s.file === f.path)) secrets.push({ rule: "env-file", description: "An .env file is part of this change", file: f.path, line: 1, confidence: "high" });

  // Dependencies
  const dep = await dependencyChanges(mergeBase, files).catch(() => ({ deps: [] as DepChange[], scripts: [], unreadable: 0 }));
  if (dep.unreadable) notes.push(`${dep.unreadable} dependency file${dep.unreadable === 1 ? "" : "s"} couldn't be compared.`);

  // Blast radius, test coverage, hotspots, reviewers: all from what RepoMind already computes.
  const codePaths = live.filter((f) => f.kind === "code").map((f) => f.path).slice(0, 200);
  let blast: BlastResult | null = null;
  if (codePaths.length) blast = await blastRadius(codePaths).catch(() => { notes.push("Blast radius couldn't be computed."); return null; });

  const sourceChanged = live.filter((f) => f.kind === "code").length;
  const testsChanged = files.filter((f) => f.kind === "test").length;
  let untested: ReviewPack["tests"]["untested"] = [];
  try {
    const gaps = await testGaps("1y");
    untested = gaps.gaps.filter((g) => changedSet.has(g.path) && g.kind === "code" && g.coverage !== "direct")
      .map((g) => ({ path: g.path, coverage: g.coverage as "none" | "indirect", level: g.level })).slice(0, 15);
  } catch { notes.push("Test coverage couldn't be estimated."); }

  let hot: ReviewPack["hotspots"] = [];
  try { hot = (await hotspots("1y")).files.filter((h) => h.kind === "code" && changedSet.has(h.path) && h.score >= 40).slice(0, 5).map((h) => ({ path: h.path, commits: h.commits })); } catch { /* optional */ }

  // Reviewers: CODEOWNERS, then people who know the changed files and are still active. The author is left out.
  const authors = [...new Set((await git(["log", `${mergeBase}..${headSha}`, "--format=%aN"]).catch(() => "")).split("\n").filter(Boolean))].slice(0, 10);
  const co = await loadCodeowners();
  const ownerCount = new Map<string, number>();
  if (co) for (const f of live) for (const o of ownersFor(co.rules, f.path)?.owners ?? []) ownerCount.set(o, (ownerCount.get(o) ?? 0) + 1);
  const people = new Map<string, { files: number; share: number }>();
  try {
    const own = await ownership();
    const inactive = new Set(own.authors.filter((a) => a.inactive).map((a) => a.name));
    const byPath = new Map(own.files.map((f) => [f.path, f]));
    for (const f of live) for (const o of byPath.get(f.path)?.owners ?? []) {
      if (inactive.has(o.author) || authors.includes(o.author)) continue;
      const p = people.get(o.author) ?? { files: 0, share: 0 };
      p.files++; p.share += o.share; people.set(o.author, p);
    }
  } catch { /* no history */ }
  const reviewers = {
    codeowners: [...ownerCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([owner, n]) => ({ owner, files: n })),
    people: [...people.entries()].sort((a, b) => b[1].share - a[1].share).slice(0, 3).map(([name, v]) => ({ name, files: v.files, share: Math.round(v.share / Math.max(v.files, 1)) })),
    authors,
  };

  // ---------- signals ----------
  const signals: Signal[] = [];
  const add = (id: string, severity: Severity, title: string, why: string, list: string[]) => {
    if (!list.length) return;
    signals.push({ id, severity, title, why, files: list.slice(0, 8), more: Math.max(0, list.length - 8) });
  };
  const paths = (re: RegExp, pool = live) => pool.filter((f) => re.test(f.path)).map((f) => f.path);
  const highSecrets = secrets.filter((s) => s.confidence === "high");
  add("secrets", "high", "Possible secret in the added lines", "Keys and tokens in a pull request stay in git history even after they are removed. Rotate any real one.", [...new Set(highSecrets.map((s) => s.file))]);
  add("secrets-low", "medium", "A literal password or key assigned in the code", "Looks like a credential written into the file. Check it is a placeholder.", [...new Set(secrets.filter((s) => s.confidence === "low").map((s) => s.file))]);
  add("install-scripts", "high", "Install-time script added or changed", "Scripts like postinstall run on every machine that installs the package. This is the most common way malware spreads.", dep.scripts.map((s) => `${s.manifest}: ${s.name}`));
  add("lookalike", "high", "New dependency with a name like a popular package", "Look-alike names (typosquats) are used to spread malware. Check the package on its registry.", dep.deps.filter((d) => d.change === "added" && d.flags.some((x) => /looks like/.test(x))).map((d) => d.name));
  add("url-deps", "medium", "Dependency installed from a URL or git", "These skip the registry's checks and can change without a version bump.", dep.deps.filter((d) => d.flags.some((x) => /URL or git/.test(x))).map((d) => d.name));
  const added = dep.deps.filter((d) => d.change === "added" && !d.flags.length);
  add("new-deps", "low", `${added.length} new ${added.length === 1 ? "dependency" : "dependencies"}`, "Every dependency is code you now trust. Check it is maintained and needed.", added.map((d) => d.name));
  add("ci-build", "medium", "CI, Docker or build setup changed", "These files control what runs on build servers, often with access to secrets.", paths(CI_BUILD));
  add("env-file", "high", "An .env file is in the change", "Environment files usually hold real credentials.", paths(ENV_FILE).filter((p) => !ENV_EXAMPLE.test(p)));
  const manifestChanged = live.some((f) => MANIFEST.test(f.path));
  add("lock-alone", "medium", "Lockfile changed but no manifest did", "A lockfile edited by hand can point at different packages than the manifest says.", manifestChanged ? [] : paths(LOCKFILE));
  const lockChanged = live.some((f) => LOCKFILE.test(f.path));
  add("manifest-no-lock", "low", "Dependencies changed but the lockfile did not", "Others will install different versions than you tested.", lockChanged || !dep.deps.length ? [] : paths(MANIFEST));
  add("sensitive", "medium", "Touches security-sensitive code", "Names suggest login, sessions, tokens, payments or permissions. Mistakes here have outsized impact.", paths(SENSITIVE, live.filter((f) => f.kind === "code")));
  add("migration", "medium", "Database migration or SQL", "Migrations are hard to undo once they run on real data.", paths(MIGRATION));
  add("binary", "medium", "Binary files added", "Binaries can't be reviewed line by line.", live.filter((f) => f.binary && f.status === "A").map((f) => f.path));
  const exec = summary.split("\n").map((l) => l.match(/^ create mode 100755 (.+)$/)?.[1] ?? l.match(/^ mode change \d+ => 100755 (.+)$/)?.[1]).filter((p): p is string => Boolean(p)).slice(0, 20);
  add("executable", "medium", "File made executable", "New programs or scripts can run directly.", exec);
  add("tests-deleted", "medium", "Tests deleted", "Removing tests lowers what protects the code. Check it is intentional.", files.filter((f) => f.status === "D" && f.kind === "test").map((f) => f.path));
  const noneCovered = untested.filter((u) => u.coverage === "none");
  add("no-tests", noneCovered.length ? "medium" : "low", "Code changed with no test change", "No test file was touched. Is the new behaviour covered somewhere?", sourceChanged > 0 && testsChanged === 0 ? live.filter((f) => f.kind === "code").map((f) => f.path) : []);
  add("untested-files", "low", "Changed files no test reaches", "No test imports these files, directly or through other code.", noneCovered.map((u) => u.path));
  add("hotspot", "low", "Touches files that change a lot", "Frequently changed files are where merge conflicts and bugs gather.", hot.map((h) => h.path));
  add("big-files", "low", "Large changes in one file", "Over 500 changed lines in one file is hard to review well.", live.filter((f) => f.added + f.removed > 500 && !LOCKFILE.test(f.path)).map((f) => f.path));
  const bigPr = sum.added + sum.removed > 1000 || sum.files > 40;
  if (bigPr) signals.push({ id: "big-pr", severity: "medium", title: "Large pull request", why: "Big changes get skimmed. Consider splitting it into smaller ones.", files: [], more: 0 });
  if (sum.code >= 5 && sum.docs === 0) signals.push({ id: "no-docs", severity: "info", title: "No docs changed", why: "If behaviour people rely on changed, the docs may need an update.", files: [], more: 0 });
  const order: Severity[] = ["high", "medium", "low", "info"];
  signals.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));

  // ---------- verdict ----------
  const level: Level = signals.some((s) => s.severity === "high") || blast?.risk === "high" ? "high" : signals.some((s) => s.severity === "medium") || blast?.risk === "medium" ? "medium" : "low";
  const headline = !files.length ? `No changes compared with ${baseRef}`
    : level === "high" ? "Needs a careful review" : level === "medium" ? "Worth a closer look at a few things" : "Small and low-risk";

  const notInChange = (blast?.coChanged ?? []).filter((c) => !changedSet.has(c.id)).slice(0, 6).map((c) => ({ id: c.id, with: c.with, confidence: c.confidence }));
  const checklist: string[] = [];
  if (blast?.testCommand) checklist.push(`Run the affected tests: ${blast.testCommand}`);
  if (highSecrets.length) checklist.push("Confirm none of the flagged lines is a real secret, and rotate it if one is");
  if (dep.scripts.length) checklist.push("Read the new install script before merging");
  if (dep.deps.some((d) => d.change === "added")) checklist.push("Check each new dependency on its registry: maintained, popular, needed");
  if (noneCovered.length) checklist.push(`Ask for a test covering ${noneCovered.slice(0, 3).map((u) => u.path.split("/").pop()).join(", ")}`);
  if (notInChange.length) checklist.push(`Ask whether ${notInChange.slice(0, 2).map((c) => c.id.split("/").pop()).join(" and ")} should change too (they usually change with these files)`);
  if (signals.some((s) => s.id === "sensitive")) checklist.push("Have someone who knows the security-sensitive code look at it");
  if (signals.some((s) => s.id === "migration")) checklist.push("Check the migration can be rolled back");
  if (bigPr) checklist.push("Consider splitting this into smaller pull requests");

  const result: ReviewPack = {
    base: { ref: baseRef, label: resolved.label, sha: mergeBase },
    head: { sha: headSha, branch, uncommitted },
    level, headline, summary: sum, files: files.slice(0, 300), areas, signals,
    blast: blast ? {
      risk: blast.risk, affected: blast.affected.filter((a) => !a.isTest).length, tests: blast.tests.map((t) => t.id).slice(0, 12), testCommand: blast.testCommand, reasons: blast.reasons.slice(0, 4),
      notInChange,
    } : null,
    tests: { changed: testsChanged, sourceChanged, untested }, secrets, deps: dep.deps, hotspots: hot, reviewers, checklist, notes, markdown: "",
  };
  result.markdown = toMarkdown(result);
  return result;
}

// ---------- Markdown for a pull request comment ----------
// Repository text (file names, author names, commands) is untrusted: it goes inside code spans or is escaped, and
// @names are wrapped in code so the comment never notifies anyone.
export function toMarkdown(r: ReviewPack): string {
  const L: string[] = [MARKER, `## RepoMind review: ${r.headline}`];
  if (!r.summary.files) return L.concat(`Nothing differs from ${mdCode(r.base.ref)}.`).join("\n\n") + "\n";
  L.push(`Compared with ${mdCode(r.base.ref)} (${r.base.sha.slice(0, 7)}): **${r.summary.files}** file${r.summary.files === 1 ? "" : "s"}, +${r.summary.added} −${r.summary.removed}. ${r.summary.code} code, ${r.summary.tests} test, ${r.summary.docs} docs, ${r.summary.config + r.summary.other} other.`);
  const rows: string[][] = [];
  if (r.blast) rows.push(["Blast radius", `${r.blast.risk} · ${r.blast.affected} other file${r.blast.affected === 1 ? "" : "s"} depend on the changed code${r.blast.tests.length ? ` · ${r.blast.tests.length} test file${r.blast.tests.length === 1 ? "" : "s"} cover it` : ""}`]);
  rows.push(["Tests", r.tests.sourceChanged ? `${r.tests.changed} test file${r.tests.changed === 1 ? "" : "s"} changed with ${r.tests.sourceChanged} source file${r.tests.sourceChanged === 1 ? "" : "s"}${r.tests.untested.some((u) => u.coverage === "none") ? ` · ${r.tests.untested.filter((u) => u.coverage === "none").length} changed with no test reaching them` : ""}` : "no source files changed"]);
  rows.push(["Secrets", r.secrets.length ? `${r.secrets.length} possible in the added lines` : "none found in the added lines"]);
  const added = r.deps.filter((d) => d.change === "added");
  rows.push(["Dependencies", r.deps.length ? `${added.length} added, ${r.deps.filter((d) => d.change === "changed").length} changed, ${r.deps.filter((d) => d.change === "removed").length} removed` : "unchanged"]);
  const who = [...r.reviewers.codeowners.map((c) => mdCode(c.owner)), ...r.reviewers.people.map((p) => mdText(p.name))];
  if (who.length) rows.push(["Suggested reviewers", who.join(", ")]);
  L.push("| | |\n|---|---|\n" + rows.map(([a, b]) => `| ${a} | ${b.replace(/\|/g, "\\|")} |`).join("\n"));

  const sev = { high: "🔴 High", medium: "🟠 Medium", low: "🔵 Low", info: "⚪ Info" } as const;
  if (r.signals.length) {
    L.push("### Where to look\n\n" + r.signals.slice(0, 10).map((s) => `- **${sev[s.severity]}: ${mdText(s.title)}.** ${s.why}${s.files.length ? ` ${s.files.slice(0, 4).map(mdCode).join(", ")}${s.files.length + s.more > 4 ? ` and ${s.files.length + s.more - 4} more` : ""}` : ""}`).join("\n"));
  }
  const flagged = r.deps.filter((d) => d.change === "added" && d.flags.length);
  if (flagged.length) L.push("### Dependencies to check\n\n" + flagged.slice(0, 8).map((d) => `- ${mdCode(d.name)} ${d.to ? mdCode(d.to) : ""}: ${d.flags.map(mdText).join("; ")}`).join("\n"));
  if (r.blast?.notInChange.length) L.push("### Usually changes together\n\nThese files often change with the ones in this PR but are not in it:\n\n" + r.blast.notInChange.slice(0, 5).map((c) => `- ${mdCode(c.id)} (${c.confidence}% of the time)`).join("\n"));
  if (r.checklist.length) L.push("### Reviewer checklist\n\n" + r.checklist.map((c) => { const m = c.match(/^(Run the affected tests: )(.+)$/); return `- [ ] ${m ? mdText(m[1]) + mdCode(m[2]) : mdText(c)}`; }).join("\n"));
  if (r.notes.length) L.push(r.notes.map((n) => `_${mdText(n)}_`).join("\n\n"));
  L.push("<sub>Generated by RepoMind from static analysis of the diff and git history. These are signals to guide a review, not a verdict. Nothing in the change was run.</sub>");
  return L.join("\n\n") + "\n";
}
