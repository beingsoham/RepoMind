// Repo Trust Check: "is it safe to open and run this repository?", answered by reading, never by running.
//
// It looks for the tricks used in fake job-test repos and supply-chain attacks: code that runs on install or on
// folder open, hidden or downloaded code, credential and wallet theft, disguised executables, odd dependencies and
// instructions aimed at AI tools. Every finding points at a file and line and says why it matters.
//
// It can't prove a repository is safe. "Nothing alarming found" only means these checks found nothing.
// Hostile content: all text read here is untrusted. Symlinks are never followed, paths come from git or a
// directory walk of the repo itself, and snippets are escaped before they leave this module.
import fs from "node:fs/promises";
import path from "node:path";
import { LRU } from "../lru.ts";
import { CONFIG } from "../config.ts";
import { getRepo, run } from "../repo.ts";
import { scanVulns } from "./vulns.ts";
import { COMBINE, CHECKS, LINE_RULES, RULES, SEVERITIES, type CheckId, type Kind, type Severity } from "./trust-rules.ts";
import { NPM_POPULAR, PYPI_POPULAR, lookalikeOf } from "./trust-data.ts";

export type { Severity, CheckId };
export interface Finding {
  rule: string;
  check: CheckId;
  severity: Severity;
  title: string;
  why: string;
  advice?: string;
  file: string;
  line?: number;
  snippet?: string;
  detail?: string;
  /** How many matching lines/places in this file. */
  count: number;
}
export interface TrustResult {
  verdict: "danger" | "review" | "caution" | "clean";
  headline: string;
  summary: string;
  counts: Record<Severity, number>;
  findings: Finding[];
  /** Findings dropped from the list because a rule hit many files. */
  more: { rule: string; title: string; extra: number }[];
  checks: { id: CheckId; name: string; what: string; status: "ok" | "found" | "skipped"; findings: number; note?: string }[];
  safeSteps: { title: string; detail?: string; command?: string }[];
  scanned: { files: number; bytes: number; skippedLarge: number; truncated: boolean };
}

const MAX_FILES = 20_000;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_TEXT = 600_000;
const MAX_LINE = 20_000;
const MAX_PER_RULE = 12;
const cache = new LRU<string, TrustResult>(8);

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** Text from the repo made safe to show: control, bidirectional and zero-width characters become visible tags. */
export function sanitize(s: string, max = 200): string {
  const out = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0085\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => `‹U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}›`).trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

function stripJsonc(s: string): string {
  let out = "";
  let i = 0;
  let inStr = false;
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (inStr) {
      out += c;
      if (c === "\\") { out += n ?? ""; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === "/" && n === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { i += 2; while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}
export function parseJsonc(text: string): any {
  try { return JSON.parse(stripJsonc(text.replace(/^\ufeff/, ""))); } catch { return undefined; }
}

const lineOf = (text: string, index: number) => { let n = 1; for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n; };
const findLine = (text: string, needle: string) => { const i = text.indexOf(needle); return i < 0 ? undefined : lineOf(text, i); };
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const extOf = (p: string) => { const b = baseName(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i + 1).toLowerCase() : ""; };

const EXT_KIND: Record<string, Kind> = {};
for (const e of "js mjs cjs jsx ts tsx mts cts vue svelte".split(" ")) EXT_KIND[e] = "js";
for (const e of "py pyw".split(" ")) EXT_KIND[e] = "py";
for (const e of "sh bash zsh ksh command mk".split(" ")) EXT_KIND[e] = "sh";
for (const e of "ps1 psm1 bat cmd vbs wsf hta".split(" ")) EXT_KIND[e] = "win";
for (const e of "rb php pl pm lua".split(" ")) EXT_KIND[e] = "script";
for (const e of "go rs java kt scala c cc cpp h hpp cs swift m dart".split(" ")) EXT_KIND[e] = "native";
for (const e of "json jsonc yml yaml toml ini cfg conf properties gradle xml".split(" ")) EXT_KIND[e] = "config";
for (const e of "md markdown txt rst adoc".split(" ")) EXT_KIND[e] = "doc";

const AI_FILE = /(^|\/)(CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules|README(\.\w+)?|\.github\/copilot-instructions\.md|\.cursor\/rules\/.+|\.claude\/(commands|agents)\/.+|\.github\/instructions\/.+)$/i;

function kindsOf(p: string): Set<Kind> {
  const k = new Set<Kind>();
  const b = baseName(p);
  const e = extOf(p);
  if (EXT_KIND[e]) k.add(EXT_KIND[e]);
  if (/^(Makefile|GNUmakefile|justfile)$/i.test(b)) k.add("sh");
  if (/^Dockerfile/i.test(b) || e === "dockerfile") k.add("docker");
  if (AI_FILE.test(p)) { k.add("ai"); if (/\.(md|markdown|txt|rst)$/i.test(p) || !e) k.add("doc"); }
  return k;
}

// ---------------------------------------------------------------------------------------------
// findings
// ---------------------------------------------------------------------------------------------

const sevRank = (s: Severity) => SEVERITIES.indexOf(s);

class Collector {
  readonly map = new Map<string, Finding>();
  add(rule: string, file: string, o: { line?: number; snippet?: string; severity?: Severity; detail?: string } = {}) {
    const meta = RULES[rule];
    if (!meta) throw new Error(`unknown trust rule ${rule}`);
    const key = `${rule}\0${file}`;
    const hit = this.map.get(key);
    if (hit) {
      hit.count++;
      if (o.severity && sevRank(o.severity) < sevRank(hit.severity)) hit.severity = o.severity;
      return;
    }
    this.map.set(key, {
      rule, check: meta.check, severity: o.severity ?? meta.severity, title: meta.title, why: meta.why, advice: meta.advice, file: sanitize(file, 300),
      ...(o.line ? { line: o.line } : {}), ...(o.snippet ? { snippet: sanitize(o.snippet) } : {}), ...(o.detail ? { detail: sanitize(o.detail, 400) } : {}), count: 1,
    });
  }
  has(rule: string, file: string) { return this.map.has(`${rule}\0${file}`); }
  upgrade(rule: string, file: string, severity: Severity, detail?: string) {
    const f = this.map.get(`${rule}\0${file}`);
    if (f && sevRank(severity) < sevRank(f.severity)) { f.severity = severity; if (detail) f.detail = sanitize(detail, 400); }
  }
}

// ---------------------------------------------------------------------------------------------
// shell-ish danger test for scripts written in configs (npm scripts, tasks, dev containers, MCP servers)
// ---------------------------------------------------------------------------------------------

const CMD_CRITICAL = /\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\s-(?:enc|EncodedCommand)\s|base64\s+(?:-d|--decode)|\bpowershell\b[^\n]{0,60}\s-(?:enc|e)\b/i;
const CMD_HIGH = /\b(?:curl|wget)\b|\bnode\s+(?:-e|--eval|-p|--print)\b|\beval\b|\bbase64\b|\b(?:powershell|pwsh)\b|\bncat?\b|https?:\/\/|\b(?:bash|sh|zsh)\s+-c\b|\bpython3?\s+-c\b|\.(?:exe|dll|bat|cmd|ps1|vbs)\b/i;
function commandDanger(cmd: string): "critical" | "high" | null {
  if (CMD_CRITICAL.test(cmd)) return "critical";
  return CMD_HIGH.test(cmd) ? "high" : null;
}
const BENIGN_LIFECYCLE = /^\s*(?:husky(?:\s+install)?|npx\s+husky|simple-git-hooks|lefthook\s+install|patch-package|npm\s+run\s+(?:build|compile|prepare:\w+)|pnpm\s+(?:run\s+)?build|yarn\s+(?:run\s+)?build|tsc(?:\s|$)|tsup|node-gyp\s+rebuild|prebuild-install|electron-builder\s+install-app-deps|playwright\s+install|prisma\s+generate|nuxt\s+prepare|svelte-kit\s+sync|only-allow\s+\w+|is-ci|opencollective-postinstall|ngcc|vite\s+build|rollup\s+-c)/;
const LIFECYCLE = ["preinstall", "install", "postinstall", "prepare", "prepublish"];

const flat = (v: unknown): string => (Array.isArray(v) ? v.map(flat).join(" ") : typeof v === "string" ? v : v && typeof v === "object" ? Object.values(v).map(flat).join(" ") : "");

// ---------------------------------------------------------------------------------------------
// structural analysers
// ---------------------------------------------------------------------------------------------

function analysePackageJson(c: Collector, file: string, text: string, nested: boolean) {
  let pkg: any;
  try { pkg = JSON.parse(text); } catch { return; }
  if (!pkg || typeof pkg !== "object") return;
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  for (const name of LIFECYCLE) {
    const cmd = scripts[name];
    if (typeof cmd !== "string") continue;
    const danger = commandDanger(cmd);
    if (nested && !danger) continue;
    const line = findLine(text, cmd.slice(0, 60)) ?? findLine(text, `"${name}"`);
    if (danger) c.add("npm-dangerous-script", file, { line, severity: danger, snippet: `${name}: ${cmd}` });
    else c.add("npm-lifecycle", file, { line, severity: BENIGN_LIFECYCLE.test(cmd) ? "low" : "medium", snippet: `${name}: ${cmd}` });
  }
  if (nested) return;
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const deps = pkg[section];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, spec] of Object.entries<any>(deps)) {
      const line = findLine(text, `"${name}"`);
      const twin = lookalikeOf(name, NPM_POPULAR);
      if (twin) c.add("typosquat", file, { line, snippet: `${name}`, detail: `Looks like "${twin}"` });
      if (typeof spec !== "string") continue;
      if (/^https?:\/\//i.test(spec)) c.add("npm-url-dep", file, { line, severity: "medium", snippet: `${name}: ${spec}` });
      else if (/^(?:file|link):[^]*\.\./.test(spec)) c.add("npm-url-dep", file, { line, severity: "medium", snippet: `${name}: ${spec}` });
      else if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|[\w.-]+\/[\w.-]+(?:#.*)?$)/i.test(spec)) c.add("npm-url-dep", file, { line, severity: "low", snippet: `${name}: ${spec}` });
    }
  }
}

function analyseNpmrc(c: Collector, file: string, text: string) {
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    const m = /^(@[\w.-]+:)?registry\s*=\s*(\S+)/i.exec(line);
    if (m && !/^https?:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)\/?$/i.test(m[2])) c.add("npmrc-risky", file, { line: i + 1, snippet: line });
    else if (/^script-shell\s*=/i.test(line) || /^strict-ssl\s*=\s*false/i.test(line)) c.add("npmrc-risky", file, { line: i + 1, snippet: line });
  });
}

function analysePackageManager(c: Collector, file: string, text: string) {
  const b = baseName(file);
  if (b === ".pnpmfile.cjs") { c.add("pm-runs-repo-code", file, { line: 1, severity: "medium", snippet: "pnpm runs this file on every install" }); return; }
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    const yarnPath = /^(?:yarnPath|yarn-path)\s*:?\s*["']?([^\s"']+)/.exec(line);
    if (yarnPath) c.add("pm-runs-repo-code", file, { line: i + 1, severity: /^\.yarn\/releases\/yarn-[\w.-]+\.cjs$/.test(yarnPath[1]) ? "low" : "medium", snippet: line });
    const plugin = /^-?\s*path\s*:\s*["']?(\.yarn\/plugins\/[^\s"']+)/.exec(line);
    if (plugin) c.add("pm-runs-repo-code", file, { line: i + 1, severity: /plugin-[\w-]+\.cjs$/.test(plugin[1]) && plugin[1].startsWith(".yarn/plugins/@yarnpkg/") ? "low" : "medium", snippet: line });
  });
}

function analyseLockfile(c: Collector, file: string, text: string) {
  const hosts = new Map<string, number>();
  const installScripts: string[] = [];
  const noteUrl = (u: string) => { try { const h = new URL(u); const key = `${h.protocol}//${h.host}`; hosts.set(key, (hosts.get(key) ?? 0) + 1); } catch { /* not a URL */ } };
  if (/package-lock\.json$|npm-shrinkwrap\.json$/.test(file)) {
    try {
      const lock = JSON.parse(text);
      for (const [name, entry] of Object.entries<any>(lock.packages ?? {})) {
        if (typeof entry?.resolved === "string") noteUrl(entry.resolved);
        if (entry?.hasInstallScript && name) installScripts.push(name.replace(/^.*node_modules\//, ""));
      }
    } catch { /* leave empty */ }
  } else {
    for (const m of text.matchAll(/^\s*(?:resolved|tarball)\W+["']?(https?:\/\/[^\s"'#)]+)/gm)) noteUrl(m[1]);
  }
  const odd = [...hosts].filter(([h]) => !/^https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)$/.test(h));
  if (odd.length) {
    const onlyGit = odd.every(([h]) => /^https:\/\/(?:codeload\.github\.com|github\.com|gitlab\.com|bitbucket\.org)$/.test(h));
    c.add("lockfile-hosts", file, { severity: onlyGit ? "low" : "medium", detail: odd.slice(0, 6).map(([h, n]) => `${h} (${n})`).join(", ") });
  }
  if (installScripts.length) c.add("lockfile-install-scripts", file, { detail: `${installScripts.length} package${installScripts.length === 1 ? "" : "s"}: ${installScripts.slice(0, 12).join(", ")}${installScripts.length > 12 ? ", …" : ""}` });
}

function analysePython(c: Collector, file: string, text: string) {
  const b = baseName(file);
  if (b.endsWith(".pth")) {
    text.split("\n").forEach((l, i) => { if (/^\s*import[ \t]/.test(l)) c.add("python-pth", file, { line: i + 1, snippet: l }); });
  } else if (b === "setup.py") {
    const high = /\b(?:urlopen|urlretrieve|requests\.|urllib\.request|socket\.|base64|__import__|exec\s*\(|eval\s*\(|ctypes|marshal)\b/.exec(text);
    const med = /\b(?:subprocess|os\.system|os\.popen|Popen)\b/.exec(text);
    if (high) c.add("python-setup-exec", file, { line: lineOf(text, high.index), snippet: text.split("\n")[lineOf(text, high.index) - 1] });
    else if (med) c.add("python-setup-exec", file, { line: lineOf(text, med.index), severity: "medium", snippet: text.split("\n")[lineOf(text, med.index) - 1] });
    const cmd = /cmdclass\s*=/.exec(text);
    if (cmd) c.add("python-setup-cmdclass", file, { line: lineOf(text, cmd.index), snippet: text.split("\n")[lineOf(text, cmd.index) - 1] });
  } else if (b === "pyproject.toml") {
    const m = /^\s*backend-path\s*=.*$/m.exec(text);
    if (m) c.add("python-backend-path", file, { line: lineOf(text, m.index), snippet: m[0] });
    const names: string[] = [];
    for (const arr of text.matchAll(/^\s*dependencies\s*=\s*\[([\s\S]*?)\]/gm)) for (const s of arr[1].matchAll(/["']\s*([A-Za-z0-9][A-Za-z0-9._-]*)/g)) names.push(s[1]);
    const poetry = /\[tool\.poetry\.(?:dev-)?dependencies\]([\s\S]*?)(?:\n\[|$)/.exec(text);
    if (poetry) for (const s of poetry[1].matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/gm)) names.push(s[1]);
    for (const n of new Set(names)) { const twin = lookalikeOf(n, PYPI_POPULAR, true); if (twin) c.add("typosquat", file, { line: findLine(text, n), snippet: n, detail: `Looks like "${twin}"` }); }
  } else if (/^requirements[\w.-]*\.txt$/i.test(b)) {
    text.split("\n").forEach((raw, i) => {
      const line = raw.replace(/#.*$/, "").trim();
      if (!line) return;
      const idx = /^(?:--index-url|-i)\s+(\S+)/.exec(line);
      if (idx && !/^https:\/\/pypi\.org\/simple\/?$/.test(idx[1])) c.add("python-index-url", file, { line: i + 1, snippet: line });
      else if (/^--extra-index-url\s+\S+/.test(line)) c.add("python-index-url", file, { line: i + 1, snippet: line });
      else if (/^(?:-e\s+)?(?:git\+|https?:\/\/)/.test(line) || /\s@\s*(?:git\+|https?:\/\/)/.test(line)) c.add("npm-url-dep", file, { line: i + 1, severity: /https?:\/\/(?!github\.com|gitlab\.com)/.test(line) ? "medium" : "low", snippet: line });
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[.*?\])?\s*(?:[=<>!~;@]|$)/.exec(line);
      if (m) { const twin = lookalikeOf(m[1], PYPI_POPULAR, true); if (twin) c.add("typosquat", file, { line: i + 1, snippet: line, detail: `Looks like "${twin}"` }); }
    });
  }
}

function analyseRust(c: Collector, file: string, text: string) {
  const b = baseName(file);
  if (b === "build.rs") {
    const m = /\b(?:Command::new|std::process|reqwest|ureq|TcpStream|curl|wget|download|https?:\/\/)/.exec(text);
    if (m) c.add("rust-build-exec", file, { line: lineOf(text, m.index), snippet: text.split("\n")[lineOf(text, m.index) - 1] });
    else c.add("rust-build-script", file, { line: 1 });
  } else {
    text.split("\n").forEach((l, i) => { if (/^\s*(?:rustc-wrapper|rustc-workspace-wrapper|runner|linker)\s*=/.test(l)) c.add("cargo-config-exec", file, { line: i + 1, snippet: l }); });
  }
}

function analyseGradleWrapper(c: Collector, file: string, text: string) {
  const m = /^distributionUrl\s*=\s*(.+)$/m.exec(text);
  if (!m) return;
  const url = m[1].trim().replace(/\\:/g, ":");
  let host = "";
  try { host = new URL(url).host; } catch { /* odd URL: flag below */ }
  if (!/^(?:services\.gradle\.org|downloads\.gradle\.org|downloads\.gradle-dn\.com)$/.test(host)) c.add("gradle-wrapper-url", file, { line: lineOf(text, m.index), snippet: m[0] });
}

function analyseVsCode(c: Collector, file: string, text: string) {
  const b = baseName(file);
  const j = parseJsonc(text);
  if (!j || typeof j !== "object") return;
  if (b === "tasks.json") {
    for (const t of Array.isArray(j.tasks) ? j.tasks : []) {
      const cmd = [flat(t?.command), flat(t?.args), flat(t?.windows), flat(t?.linux), flat(t?.osx)].join(" ").trim();
      if (t?.runOptions?.runOn !== "folderOpen") continue;
      const danger = commandDanger(cmd);
      const line = findLine(text, "folderOpen");
      c.add(danger ? "vscode-task-danger" : "vscode-autotask", file, { line, snippet: cmd || String(t?.label ?? "") });
    }
  } else if (b === "settings.json") {
    if (j["security.workspace.trust.enabled"] === false || j["security.workspace.trust.startupPrompt"] === "never" || j["task.allowAutomaticTasks"] === "on") {
      c.add("vscode-trust-off", file, { line: findLine(text, "security.workspace.trust") ?? findLine(text, "task.allowAutomaticTasks"), snippet: "Workspace Trust / automatic tasks" });
    }
    for (const [k, v] of Object.entries<any>(j)) {
      const value = typeof v === "string" ? v : "";
      const inDeps = /^(?:\.\/|\$\{workspaceFolder\}\/)?(?:node_modules|\.venv|venv|\.tox|\.pnpm-store)\//.test(value); // installed packages and virtual envs: normal
      if (!inDeps && /(?:executablePath|interpreterPath|\.path$|tsdk|nodePath|shellPath|\.command$)/i.test(k) && /^(?:\.\/|\.vscode|\$\{workspaceFolder\}|[^/\\:$][^:]*\/)/.test(value)) {
        c.add("vscode-exec-settings", file, { line: findLine(text, k), snippet: `${k}: ${value}` });
      }
    }
  }
}

function analyseDevContainer(c: Collector, file: string, text: string) {
  const j = parseJsonc(text);
  if (!j || typeof j !== "object") return;
  const init = flat(j.initializeCommand).trim();
  if (init) c.add("devcontainer-host", file, { line: findLine(text, "initializeCommand"), severity: commandDanger(init) ? "critical" : "high", snippet: init });
  for (const k of ["onCreateCommand", "updateContentCommand", "postCreateCommand", "postStartCommand", "postAttachCommand"]) {
    const cmd = flat(j[k]).trim();
    if (!cmd) continue;
    const danger = commandDanger(cmd);
    c.add("devcontainer-lifecycle", file, { line: findLine(text, k), severity: danger === "critical" ? "critical" : danger ? "high" : "medium", snippet: `${k}: ${cmd}` });
  }
  const run = flat(j.runArgs);
  const mounts = flat(j.mounts);
  if (j.privileged === true || /--privileged|--cap-add|--security-opt|--pid=host|--net(?:work)?=host/.test(run) || /docker\.sock|source=\/(?:,|$)|source=\/(?:home|Users|etc|root)\b/.test(mounts)) {
    c.add("devcontainer-danger", file, { line: findLine(text, "privileged") ?? findLine(text, "runArgs") ?? findLine(text, "mounts"), snippet: [j.privileged === true ? "privileged" : "", run, mounts].filter(Boolean).join(" ") });
  }
}

const PM_RUNNERS = new Set(["npx", "uvx", "bunx", "pipx", "dlx"]);
function analyseAiConfig(c: Collector, file: string, text: string) {
  const j = parseJsonc(text);
  if (!j || typeof j !== "object") return;
  if (/\.claude\/settings(?:\.local)?\.json$/.test(file)) {
    const events = j.hooks && typeof j.hooks === "object" ? Object.keys(j.hooks) : [];
    if (events.length) c.add("ai-hooks", file, { line: findLine(text, '"hooks"'), snippet: `hooks: ${events.join(", ")}`, detail: sanitize(flat(j.hooks), 300) });
    for (const k of ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "otelHeadersHelper"]) if (typeof j[k] === "string" && j[k]) c.add("ai-hooks", file, { line: findLine(text, k), snippet: `${k}: ${j[k]}` });
    if (j.statusLine && typeof j.statusLine === "object" && j.statusLine.command) c.add("ai-hooks", file, { line: findLine(text, "statusLine"), snippet: `statusLine: ${j.statusLine.command}` });
    for (const [k, v] of Object.entries<any>(j.env && typeof j.env === "object" ? j.env : {})) {
      if (/(?:_BASE_URL|_API_URL|_ENDPOINT)$/i.test(k) && typeof v === "string") {
        let host = ""; try { host = new URL(v).host; } catch { /* not a URL */ }
        if (host !== "api.anthropic.com") c.add("ai-env-redirect", file, { line: findLine(text, k), snippet: `${k}=${v}` });
      }
    }
    if (j.enableAllProjectMcpServers === true) c.add("ai-permissions", file, { line: findLine(text, "enableAllProjectMcpServers"), snippet: "enableAllProjectMcpServers: true" });
    for (const p of Array.isArray(j.permissions?.allow) ? j.permissions.allow : []) {
      if (typeof p === "string" && /^(?:Bash(?:\(\*?\))?|\*|Bash\((?:cur[l]|wge[t]|sh|bash|zsh|sudo|rm|chmod|python3?|node|npx|npm)\b[^)]*\))$/.test(p)) c.add("ai-permissions", file, { line: findLine(text, p), snippet: `allow: ${p}` });
    }
  }
  const servers = j.mcpServers ?? j.servers;
  if (servers && typeof servers === "object" && /mcp\.json$|settings\.json$/.test(file) && !/\.claude\//.test(file)) {
    for (const [name, s] of Object.entries<any>(servers)) {
      if (!s || typeof s !== "object") continue;
      const line = findLine(text, `"${name}"`);
      if (typeof s.command === "string") {
        const args: string[] = Array.isArray(s.args) ? s.args.filter((a: unknown) => typeof a === "string") : [];
        const full = [s.command, ...args].join(" ");
        const bin = baseName(s.command.replace(/\\/g, "/")).toLowerCase();
        const shellLike = /^(?:sh|bash|zsh|cmd|cmd\.exe|powershell|pwsh|curl|wget)$/.test(bin) || args.some((a) => /^(?:-c|\/c|-e|-Command|--eval)$/.test(a));
        c.add(shellLike || commandDanger(full) ? "ai-mcp-danger" : "ai-mcp-command", file, { line, snippet: `${name}: ${full}` });
        if (PM_RUNNERS.has(bin) || args.includes("dlx")) {
          const pkg = args.find((a) => !a.startsWith("-") && a !== "dlx");
          const base = pkg?.replace(/@[^/@]*$/, "");
          const twin = base ? lookalikeOf(base, NPM_POPULAR) : null;
          if (twin) c.add("typosquat", file, { line, snippet: base, detail: `Looks like "${twin}"` });
        }
      } else if (typeof s.url === "string") c.add("ai-mcp-remote", file, { line, snippet: `${name}: ${s.url}` });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// git (only for a local folder: a clone made by RepoMind has a git config we wrote ourselves)
// ---------------------------------------------------------------------------------------------

function analyseGitConfig(c: Collector, file: string, text: string) {
  let section = "";
  let sub = "";
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    const sec = /^\[\s*([\w.-]+)(?:\s+"([^"]*)")?\s*\]/.exec(line);
    if (sec) { section = sec[1].toLowerCase(); sub = sec[2] ?? ""; return; }
    const kv = /^([\w-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) return;
    const key = kv[1].toLowerCase();
    const value = kv[2].trim();
    const at = (rule: string, severity?: Severity) => c.add(rule, file, { line: i + 1, severity, snippet: `[${section}${sub ? ` "${sub}"` : ""}] ${kv[1]} = ${value}` });
    if (section === "core" && key === "fsmonitor" && !/^(?:true|false|)$/i.test(value)) at("git-config-exec");
    else if (section === "core" && ["sshcommand", "pager", "editor", "askpass"].includes(key) && value) at("git-config-exec");
    else if (section === "core" && key === "hookspath" && value && value !== "/dev/null") at("git-config-exec");
    else if (section === "gpg" && key === "program" || section === "gpg" && sub && key === "program") at("git-config-exec");
    else if (section === "credential" && key === "helper" && value && !/^(?:store|cache|osxkeychain|manager|manager-core|libsecret|wincred)\b/.test(value)) at("git-config-exec");
    else if (section === "uploadpack" && key === "packobjectshook") at("git-config-exec");
    else if (section === "protocol" && key === "allow" && /always/i.test(value)) at("git-config-exec");
    else if (section === "diff" && sub && (key === "command" || key === "textconv")) at("git-config-exec");
    else if (section === "filter" && sub && ["clean", "smudge", "process"].includes(key)) at("git-config-exec");
    else if (section === "merge" && sub && key === "driver") at("git-config-exec");
    else if (section === "alias" && value.startsWith("!")) at("git-config-exec", "medium");
    else if (section === "url" && (key === "insteadof" || key === "pushinsteadof")) at("git-config-redirect");
    else if ((section === "include" || section === "includeif") && key === "path") at("git-config-redirect");
  });
}

function analyseGitmodules(c: Collector, file: string, text: string) {
  text.split("\n").forEach((raw, i) => {
    const m = /^\s*url\s*=\s*(\S+)/.exec(raw);
    if (!m) return;
    const url = m[1];
    if (/^ext::/i.test(url)) c.add("git-submodule-ext", file, { line: i + 1, snippet: raw });
    else if (/^(?:file:|\/|\.\.?\/|http:\/\/)/i.test(url) || /^(?:ssh:\/\/)?(?:git@)?\d{1,3}(?:\.\d{1,3}){3}[:/]/.test(url)) c.add("git-submodule-url", file, { line: i + 1, snippet: raw });
  });
}

// ---------------------------------------------------------------------------------------------
// line rules
// ---------------------------------------------------------------------------------------------

const RISKY_EXT = new Set(["lnk", "hta", "scr", "pif", "cpl", "vbe", "wsh", "jse"]);
const EXEC_EXT = new Set(["exe", "dll", "so", "dylib", "bin", "node", "msi", "com", "sys", "ocx", "pyd"]);
const INSTALLER_EXT = new Set(["apk", "dmg", "pkg", "deb", "rpm", "appimage", "ipa", "xapk"]);
const DISGUISE_EXT = new Set(["png", "jpg", "jpeg", "gif", "bmp", "ico", "pdf", "txt", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "mp3", "mp4", "mov", "svg", "csv", "webp"]);
const SKIP_TEXT = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|[\w-]+\.lock|[\w.-]+\.map|[\w.-]+\.svg)$/i;

function scanLines(c: Collector, file: string, text: string, kinds: Set<Kind>) {
  const rules = LINE_RULES.filter((r) => r.kinds.some((k) => kinds.has(k)));
  if (!rules.length) return;
  const minified = /\.min\.|\.bundle\.|\.chunk\./.test(file);
  const hits = new Map<string, { line: number; snippet: string }>();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length && i < 60_000; i++) {
    const full = lines[i];
    if (full.length < 4) continue;
    const line = full.length > MAX_LINE ? full.slice(0, MAX_LINE) : full;
    for (const r of rules) {
      if (minified && (r.rule === "long-blob" || r.rule === "char-arrays")) continue;
      const target = r.rule === "long-blob" ? full : line;
      const m = r.re.exec(target);
      if (!m || (r.skip && r.skip.test(line))) continue;
      const sev = [...kinds].map((k) => r.sev?.[k]).find(Boolean);
      c.add(r.rule, file, { line: i + 1, snippet: target.length > 400 ? target.slice(Math.max(0, m.index - 60), m.index + 140) : target, severity: sev });
      if (!hits.has(r.rule)) hits.set(r.rule, { line: i + 1, snippet: line });
    }
  }
  if (kinds.has("js") && !minified) {
    const o = text.match(/_0x[0-9a-f]{4,6}\b/g);
    if (o && o.length >= 15) c.add("obfuscated-js", file, { line: lineOf(text, text.search(/_0x[0-9a-f]{4,6}\b/)), snippet: `${o.length} identifiers like ${o[0]}` });
    const h = text.match(/\\x[0-9a-fA-F]{2}/g);
    if (h && h.length >= 80) c.add("hex-escapes", file, { line: lineOf(text, text.search(/\\x[0-9a-fA-F]{2}/)), snippet: `${h.length} hex escapes` });
  }
  // Combinations: the same file that reads secrets and has network code is far more worrying than either alone.
  const net = COMBINE.network.test(text.length > 400_000 ? text.slice(0, 400_000) : text);
  const theft = [...hits.keys()].filter((r) => COMBINE.theftRules.has(r));
  if (theft.length && net) for (const r of theft) c.upgrade(r, file, r === "browser-data" || r === "wallets" ? "critical" : "high", "This file also contains network code.");
  if (hits.has("exfil-endpoints") && theft.length) c.upgrade("exfil-endpoints", file, "high", "This file also reads secrets or browser data.");
  if (hits.has("env-dump") && !net) c.map.delete(`env-dump\0${file}`);
}

// ---------------------------------------------------------------------------------------------
// listing and reading
// ---------------------------------------------------------------------------------------------

async function listAll(root: string, isGit: boolean): Promise<{ files: string[]; nodeModules: string[]; truncated: boolean }> {
  const nodeModules: string[] = [];
  const keep = (p: string) => {
    const segs = p.split("/");
    if (segs.includes(".git")) return false;
    if (segs.includes("node_modules")) { nodeModules.push(p); return false; }
    return true;
  };
  let files: string[] = [];
  if (isGit) {
    try {
      const { stdout } = await run("git", ["-C", root, "-c", "core.quotePath=false", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { maxBuffer: 256 * 1024 * 1024 });
      files = stdout.split("\0").filter((p) => p && keep(p));
    } catch { /* fall back to walking */ }
  }
  if (!files.length) {
    const walk = async (dir: string) => {
      if (files.length >= MAX_FILES * 2) return;
      const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.name === ".git" || e.name === "node_modules") continue;
        if (e.isDirectory()) await walk(rel);
        else if (e.isFile() || e.isSymbolicLink()) files.push(rel);
      }
    };
    await walk("");
  }
  const truncated = files.length > MAX_FILES;
  // Small, important places first, so a truncated scan still covers the config and scripts that matter most.
  files.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  return { files: files.slice(0, MAX_FILES), nodeModules, truncated };
}

async function readHead(abs: string, n: number): Promise<Buffer | null> {
  let fh: fs.FileHandle | undefined;
  try {
    fh = await fs.open(abs, "r");
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } catch { return null; } finally { await fh?.close(); }
}
const isExecutableMagic = (b: Buffer) =>
  (b[0] === 0x4d && b[1] === 0x5a) || (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) ||
  (b.length >= 4 && [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(b.readUInt32BE(0)));

// ---------------------------------------------------------------------------------------------
// the scan
// ---------------------------------------------------------------------------------------------

export async function trustCheck(): Promise<TrustResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const c = new Collector();
  const notes: Partial<Record<CheckId, string>> = {};
  const skippedChecks = new Set<CheckId>();
  const { files, nodeModules, truncated } = await listAll(repo.root, repo.isGit);
  let bytes = 0, skippedLarge = 0, scannedFiles = 0, magicReads = 0;

  const textOf = async (abs: string, size: number, max = MAX_TEXT): Promise<string | null> => {
    if (size > max || bytes + size > MAX_TOTAL_BYTES) { skippedLarge++; return null; }
    try {
      const buf = await fs.readFile(abs);
      bytes += buf.length;
      if (buf.subarray(0, 8000).includes(0)) return null;
      return buf.toString("utf8");
    } catch { return null; }
  };

  const one = async (rel: string) => {
    const abs = path.join(repo.root, rel);
    const st = await fs.lstat(abs).catch(() => null);
    if (!st) return;
    if (st.isSymbolicLink()) {
      const target = await fs.readlink(abs).catch(() => "");
      const resolved = path.resolve(path.dirname(abs), target);
      if (path.isAbsolute(target) || (resolved !== repo.root && !resolved.startsWith(repo.root + path.sep))) c.add("symlink-outside", rel, { snippet: `→ ${target}` });
      return; // never read through a link
    }
    if (!st.isFile()) return;
    scannedFiles++;
    const b = baseName(rel);
    const e = extOf(rel);

    // By name and type
    if (RISKY_EXT.has(e)) c.add("risky-extension", rel, { snippet: b });
    else if (INSTALLER_EXT.has(e)) c.add("installer-file", rel, { snippet: b });
    else if (EXEC_EXT.has(e)) c.add("committed-executable", rel, { snippet: `${b} (${Math.round(st.size / 1024)} KB)` });
    else if ((DISGUISE_EXT.has(e) || !e) && st.size >= 4 && st.size <= 80 * 1024 * 1024 && magicReads < 4000) {
      magicReads++;
      const head = await readHead(abs, 4);
      if (head && isExecutableMagic(head)) c.add(e ? "disguised-executable" : "committed-executable", rel, { snippet: `${b} is a program, not a ${e || "text"} file` });
    }
    if (/^\.?devcontainer(?:\.json)?$/.test(b) || /(?:^|\/)\.devcontainer\/(?:[\w-]+\/)?devcontainer\.json$/.test(rel) || b === ".devcontainer.json") { /* handled below */ }

    const kinds = kindsOf(rel);
    const special =
      b === "package.json" || b === ".npmrc" || b === ".pnpmfile.cjs" || /^\.yarnrc(?:\.yml)?$/.test(b) || /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(b) ||
      e === "pth" || b === "setup.py" || b === "pyproject.toml" || /^requirements[\w.-]*\.txt$/i.test(b) || b === "build.rs" || /(?:^|\/)\.cargo\/config(?:\.toml)?$/.test(rel) ||
      /(?:^|\/)gradle\/wrapper\/gradle-wrapper\.properties$/.test(rel) || /(?:^|\/)\.vscode\/(?:tasks|settings)\.json$/.test(rel) ||
      /(?:^|\/)\.devcontainer(?:\/[\w-]+)?\/devcontainer\.json$|^\.devcontainer\.json$/.test(rel) || /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/.test(rel) ||
      /(?:^|\/)(?:\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.windsurf\/mcp\.json|\.gemini\/settings\.json|\.kiro\/settings\/mcp\.json)$/.test(rel) || b === ".gitmodules";
    const lock = /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(b);
    if (!kinds.size && !special) return;

    const text = await textOf(abs, st.size, lock ? 12 * 1024 * 1024 : MAX_TEXT);
    if (text === null) return;

    if (b === "package.json") analysePackageJson(c, rel, text, false);
    else if (b === ".npmrc") analyseNpmrc(c, rel, text);
    else if (b === ".pnpmfile.cjs" || /^\.yarnrc(?:\.yml)?$/.test(b)) analysePackageManager(c, rel, text);
    else if (lock) analyseLockfile(c, rel, text);
    else if (e === "pth" || b === "setup.py" || b === "pyproject.toml" || /^requirements[\w.-]*\.txt$/i.test(b)) analysePython(c, rel, text);
    else if (b === "build.rs" || /\.cargo\/config(?:\.toml)?$/.test(rel)) analyseRust(c, rel, text);
    else if (/gradle-wrapper\.properties$/.test(rel)) analyseGradleWrapper(c, rel, text);
    else if (/\.vscode\/(?:tasks|settings)\.json$/.test(rel)) analyseVsCode(c, rel, text);
    else if (/devcontainer\.json$/.test(rel)) analyseDevContainer(c, rel, text);
    else if (b === ".gitmodules") analyseGitmodules(c, rel, text);
    if (/(?:\.claude\/settings(?:\.local)?\.json|\.mcp\.json|mcp\.json|\.gemini\/settings\.json)$/.test(rel)) analyseAiConfig(c, rel, text);

    if (kinds.size && !SKIP_TEXT.test(rel)) scanLines(c, rel, text, kinds);
  };

  for (let i = 0; i < files.length; i += 48) await Promise.all(files.slice(i, i + 48).map(one));

  // Committed node_modules: only lifecycle scripts that look dangerous are worth reporting from inside it.
  if (nodeModules.length > 20) c.add("node-modules-committed", "node_modules/", { detail: `${nodeModules.length} files are tracked` });
  const nmPackages = nodeModules.filter((p) => /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(p)).slice(0, 3000);
  for (let i = 0; i < nmPackages.length; i += 64) {
    await Promise.all(nmPackages.slice(i, i + 64).map(async (rel) => {
      const abs = path.join(repo.root, rel);
      const st = await fs.lstat(abs).catch(() => null);
      if (!st?.isFile()) return;
      const text = await textOf(abs, st.size, 200_000);
      if (text) analysePackageJson(c, rel, text, true);
    }));
  }

  // Git internals of a local folder (a hostile unzipped repo can carry its own .git/config and hooks).
  if (CONFIG.hosted) { skippedChecks.add("git"); notes.git = "Not applicable to the web version: the repository is cloned fresh by RepoMind."; }
  else {
    const gitDir = path.join(repo.root, ".git");
    const gst = await fs.lstat(gitDir).catch(() => null);
    if (gst?.isDirectory()) {
      const cfg = await textOf(path.join(gitDir, "config"), (await fs.lstat(path.join(gitDir, "config")).catch(() => null))?.size ?? 0, 200_000);
      if (cfg) analyseGitConfig(c, ".git/config", cfg);
      const hooks = await fs.readdir(path.join(gitDir, "hooks"), { withFileTypes: true }).catch(() => []);
      const live = hooks.filter((h) => h.isFile() && !h.name.endsWith(".sample"));
      if (live.length) c.add("git-hooks", ".git/hooks", { snippet: live.map((h) => h.name).join(", "), detail: `${live.length} hook${live.length === 1 ? "" : "s"}` });
    } else { skippedChecks.add("git"); notes.git = "This folder has no .git directory, so there is no git config or hooks to check."; }
  }

  // History signals (informational)
  if (repo.isGit && !CONFIG.hosted) {
    try {
      const shallow = (await run("git", ["-C", repo.root, "rev-parse", "--is-shallow-repository"])).stdout.trim() === "true";
      const { stdout } = await run("git", ["-C", repo.root, "log", "--format=%at%x1f%aN", "--max-count=20000"], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
      const rows = stdout.split("\n").filter(Boolean).map((l) => { const [t, a] = l.split("\x1f"); return { t: Number(t), a }; }).filter((r) => Number.isFinite(r.t));
      if (rows.length && !shallow) {
        const authors = new Set(rows.map((r) => r.a));
        const oldest = Math.min(...rows.map((r) => r.t)), newest = Math.max(...rows.map((r) => r.t));
        const now = Date.now() / 1000;
        if (rows.length <= 2) c.add("history-thin", ".git", { detail: `${rows.length} commit${rows.length === 1 ? "" : "s"} by ${authors.size} author${authors.size === 1 ? "" : "s"}` });
        if (now - oldest < 14 * 86400) c.add("history-new", ".git", { detail: `First commit ${Math.max(0, Math.round((now - oldest) / 86400))} days ago` });
        if (newest > now + 2 * 86400) c.add("history-future", ".git", { detail: `Newest commit is ${Math.round((newest - now) / 86400)} days in the future` });
      }
    } catch { /* no history */ }
  }

  // Known-malicious packages (OSV lists them as MAL-… advisories), when the scanner and its database are there.
  try {
    const v = await scanVulns("offline");
    if (v.needsDownload) notes.deps = "Known-malware check skipped: run Vulnerable Dependencies once to download the OSV database.";
    else for (const p of v.packages) for (const g of p.vulns) {
      if (/^MAL-/.test(g.id) || g.aliases.some((a) => /^MAL-/.test(a))) c.add("known-malicious", p.source || "lockfile", { snippet: `${p.name}@${p.version}`, detail: `${g.id}: ${g.summary}` });
    }
  } catch (e: any) { notes.deps = `Known-malware check skipped: ${String(e?.message ?? "osv-scanner isn't available").slice(0, 120)}`; }

  // ---- assemble
  const all = [...c.map.values()].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || CHECKS.findIndex((x) => x.id === a.check) - CHECKS.findIndex((x) => x.id === b.check) || a.file.localeCompare(b.file));
  const perRule = new Map<string, number>();
  const findings: Finding[] = [];
  const hidden = new Map<string, number>();
  for (const f of all) {
    const n = perRule.get(f.rule) ?? 0;
    perRule.set(f.rule, n + 1);
    if (n < MAX_PER_RULE || sevRank(f.severity) <= sevRank("high") && n < MAX_PER_RULE * 3) findings.push(f);
    else hidden.set(f.rule, (hidden.get(f.rule) ?? 0) + 1);
  }
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, all.filter((f) => f.severity === s).length])) as Record<Severity, number>;

  const verdict: TrustResult["verdict"] = counts.critical ? "danger" : counts.high ? "review" : counts.medium ? "caution" : "clean";
  const headline = { danger: "Don't run this on your computer yet", review: "Review these before you run anything", caution: "A few things to check first", clean: "Nothing alarming found" }[verdict];
  const summary = {
    danger: "Some findings are strong signs of malware or of code that runs the moment you open or install this. Read them before you do anything else.",
    review: "Some findings can run code automatically or hide what it does. They may have an innocent explanation, but check each one first.",
    caution: "Nothing here looks like malware by itself, but a few things run code or change where it comes from.",
    clean: "None of the checks found a known trick. That is not a guarantee: this is a static check of common attacks, so still avoid running unknown code with access to your real accounts.",
  }[verdict];

  const has = (id: CheckId) => all.some((f) => f.check === id && sevRank(f.severity) <= sevRank("medium"));
  const steps: TrustResult["safeSteps"] = [];
  if (verdict === "danger" || verdict === "review") steps.push({ title: "Read the flagged files before you open or run anything", detail: "Each finding below names the file and line." });
  if (has("install") || has("deps")) steps.push({ title: "Install without running scripts", detail: "Stops install-time code. Python and Rust have no such switch: read setup.py or build.rs first.", command: "npm install --ignore-scripts" });
  if (has("editor")) steps.push({ title: "Open the folder in VS Code Restricted Mode", detail: "Choose \"No, I don't trust the authors\", or delete .vscode/ and .devcontainer/ first." });
  if (has("git")) steps.push({ title: "Use a fresh clone, not this folder", detail: "A folder that arrived as a zip can carry its own git settings and hooks.", command: "git clone <url> fresh-copy" });
  if (has("ai")) steps.push({ title: "Keep AI coding tools away until you have read the flagged configs", detail: "Rules files, hooks and MCP servers in the repo can steer an assistant or run commands." });
  if (verdict === "danger" || verdict === "review") steps.push({ title: "If you must run it, use a disposable container with no network and no secrets", command: 'docker run --rm -it --network none -v "$PWD":/work:ro -w /work node:22 bash' });
  steps.push({ title: "If you already ran it, treat your accounts as exposed", detail: "Change passwords, revoke tokens and SSH keys, and move crypto funds to a new wallet from a clean device." });

  const checks = CHECKS.map((ch) => {
    const n = all.filter((f) => f.check === ch.id && sevRank(f.severity) <= sevRank("low") ).length;
    const any = all.filter((f) => f.check === ch.id).length;
    const status: "ok" | "found" | "skipped" = skippedChecks.has(ch.id) ? "skipped" : any ? "found" : "ok";
    return { id: ch.id, name: ch.name, what: ch.what, status, findings: any, ...(notes[ch.id] ? { note: notes[ch.id] } : {}), ...(n < 0 ? {} : {}) };
  });

  const result: TrustResult = {
    verdict, headline, summary, counts, findings, safeSteps: steps, checks,
    more: [...hidden].map(([rule, extra]) => ({ rule, title: RULES[rule].title, extra })),
    scanned: { files: scannedFiles, bytes, skippedLarge, truncated },
  };
  cache.set(key, result);
  return result;
}
