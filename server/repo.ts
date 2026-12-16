// Holds the currently opened repository and lists its files.
// RepoMind never executes code from the repository: it only reads files
// and runs a fixed set of inspection commands (git, rg).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";
import { CONFIG } from "./config.ts";

const execFileP = promisify(execFile);

/**
 * Settings that make git run a command named in a repository's own .git/config (for example `core.fsmonitor`
 * runs on `git status`) are switched off for every git call. Without this, opening a folder that came with a
 * hostile .git directory (an unzipped "project") would run code, which RepoMind promises never to do.
 */
const GIT_SAFETY = [
  "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "diff.external=", "-c", "core.pager=cat",
  "-c", "credential.helper=", "-c", "core.askPass=", "-c", "core.editor=true",
];
const run = ((file: string, args?: readonly string[] | null, options?: unknown) =>
  (file === "git" ? (execFileP as any)(file, [...GIT_SAFETY, ...(args ?? [])], options) : (execFileP as any)(file, args, options))) as typeof execFileP;

export const DATA_DIR = process.env.REPOMIND_DATA_DIR ?? path.join(os.homedir(), ".repomind");
const CLONE_DIR = path.join(DATA_DIR, "repos");
const RECENT_FILE = path.join(DATA_DIR, "recent.json");

export const IGNORED_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit",
  "target", "vendor", "__pycache__", ".venv", "venv", ".tox", ".idea", ".vscode",
  "coverage", ".cache", ".turbo", ".gradle", "Pods",
]);

export const BINARY_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "tiff", "psd",
  "pdf", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "jar", "war",
  "exe", "dll", "so", "dylib", "a", "o", "class", "pyc", "wasm", "bin",
  "mp3", "mp4", "mov", "avi", "mkv", "wav", "flac", "ogg", "webm",
  "ttf", "otf", "woff", "woff2", "eot", "sqlite", "db", "lockb",
]);

export const MAX_TEXT_BYTES = 1_000_000;
const MAX_FILES = 50_000;

export interface FileEntry { path: string; size: number }

export interface Repo {
  root: string;
  /** What to pass to openRepo to open it again (folder path or repository link). */
  source?: string;
  name: string;
  isGit: boolean;
  files: FileEntry[];
  openedAt: string;
  truncated: boolean;
}

let current: Repo | null = null;

// Lets an analysis run against another tree (e.g. a git snapshot) without touching the open repo.
const override = new AsyncLocalStorage<Repo>();
export const withRepo = <T>(repo: Repo, fn: () => Promise<T>): Promise<T> => override.run(repo, fn);
/** Same, for callback-style code (Express middleware). */
export const runWithRepo = (repo: Repo, fn: () => void) => override.run(repo, fn);

export function getRepo(): Repo {
  const o = override.getStore();
  if (o) return o;
  if (!current) throw new HttpError(409, "No repository is open. Open one from the home page.");
  return current;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function expandHome(p: string) {
  return p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
}

function isGitUrl(s: string) {
  return /^(https:\/\/|git@)[^\s]+$/.test(s);
}

// Cloning: never prompt for credentials (would hang), only allow https/ssh transports
// (blocks ext::, file:// and other local-command protocols, also for redirects and submodules).
const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "echo",
  SSH_ASKPASS: "echo",
  GIT_ALLOW_PROTOCOL: "https:ssh",
  GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
};

/** Folders too broad or too sensitive to open as a "repo" (they'd expose ~/.ssh, /etc, ...). */
function refuseUnsafeRoot(root: string) {
  const home = os.homedir();
  const forbidden = new Set([path.parse(root).root, home, "/etc", "/usr", "/var", "/bin", "/sbin", "/boot", "/proc", "/sys", "/dev", "/root"]);
  if (forbidden.has(root)) throw new HttpError(400, `Refusing to open ${root}: pick a project folder instead.`);
  for (const dir of [".ssh", ".gnupg", ".aws", ".config", ".kube", ".docker"]) {
    const sensitive = path.join(home, dir);
    if (root === sensitive || root.startsWith(sensitive + path.sep)) throw new HttpError(400, `Refusing to open ${root}: it may contain credentials.`);
  }
}

async function cloneRepo(url: string): Promise<string> {
  const m = url.match(/[:/]([^/:]+)\/([^/]+?)(\.git)?\/?$/);
  if (!m) throw new HttpError(400, "Could not read owner/name from that git URL.");
  const dest = path.join(CLONE_DIR, `${m[1]}__${m[2]}`);
  await fs.mkdir(CLONE_DIR, { recursive: true });
  try {
    await fs.access(path.join(dest, ".git"));
    await run("git", ["-C", dest, "pull", "--ff-only", "--quiet"], { timeout: 60_000, env: GIT_ENV }).catch(() => {});
  } catch {
    // Hooks are never cloned, so cloning cannot run repository code.
    await run("git", ["clone", "--depth", "1", "--quiet", "--no-recurse-submodules", "--", url, dest], { timeout: 300_000, env: GIT_ENV });
  }
  return dest;
}

// ---------- Hosted mode: public repositories from allow-listed hosts ----------

/** Validate a link to a public repository: https, allow-listed host, owner/name path, no credentials. */
export function parseHostedUrl(input: string) {
  let u: URL;
  try { u = new URL(input.trim()); } catch { throw new HttpError(400, `Paste a link to a public repository, like https://github.com/owner/repo.`); }
  if (u.protocol !== "https:") throw new HttpError(400, "Only https:// links are supported.");
  if (u.username || u.password) throw new HttpError(400, "Links with credentials aren't allowed. Only public repositories can be analysed here.");
  if (u.port) throw new HttpError(400, "Links with a custom port aren't allowed.");
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!CONFIG.gitHosts.includes(host)) throw new HttpError(400, `Only public repositories on ${CONFIG.gitHosts.join(", ")} can be analysed here.`);
  const m = u.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (!m || m[1].startsWith(".") || m[2].startsWith(".")) throw new HttpError(400, "That doesn't look like a repository link (expected https://host/owner/repo).");
  return { url: `https://${host}/${m[1]}/${m[2]}.git`, key: `${host}__${m[1]}__${m[2]}`.toLowerCase(), label: `${m[1]}/${m[2]}` };
}

// Hosted clones: HTTPS only, no redirects (a redirect could point at an internal address), no prompts.
const HOSTED_GIT_ENV = { ...GIT_ENV, GIT_ALLOW_PROTOCOL: "https", GIT_SSH_COMMAND: "false" };
let cloner = async (url: string, dest: string) => {
  await run("git", ["-c", "http.followRedirects=false", "-c", "protocol.file.allow=never", "clone", "--depth", String(CONFIG.cloneDepth),
    "--single-branch", "--no-tags", "--quiet", "--no-recurse-submodules", "--", url, dest], { timeout: 180_000, env: HOSTED_GIT_ENV });
};
/** Tests replace the network clone with a local copy. */
export function __setCloner(fn: typeof cloner) { if (process.env.NODE_ENV === "test") cloner = fn; }

const inFlight = new Map<string, Promise<Repo>>();
const shared = new Map<string, { repo: Repo; fetched: number; used: number }>();
let activeClones = 0;
const waiting: (() => void)[] = [];
async function slot() {
  if (activeClones < CONFIG.maxConcurrentClones) { activeClones++; return; }
  await new Promise<void>((r) => waiting.push(r));
  activeClones++;
}
function release() { activeClones--; waiting.shift()?.(); }

async function dirSizeMb(dir: string) {
  try { const { stdout } = await run("du", ["-sk", dir], { timeout: 30_000 }); return Number(stdout.split(/\s/)[0]) / 1024; } catch { return 0; }
}

/** Clone (or reuse) a public repo for a hosted session. Visitors opening the same repo share one clone. */
async function openHosted(input: string): Promise<Repo> {
  const { url, key, label } = parseHostedUrl(input);
  const cached = shared.get(key);
  if (cached && Date.now() - cached.fetched < 10 * 60_000) { cached.used = Date.now(); return cached.repo; }
  const running = inFlight.get(key);
  if (running) return running;
  const job = (async () => {
    await slot();
    const dest = path.join(CLONE_DIR, key);
    try {
      await fs.mkdir(CLONE_DIR, { recursive: true });
      await fs.rm(dest, { recursive: true, force: true }); // fresh clone: simpler and safer than pulling
      try { await cloner(url, dest); }
      catch (e: any) {
        await fs.rm(dest, { recursive: true, force: true });
        const msg = String(e?.stderr ?? e?.message ?? "");
        if (/not found|could not read|authentication|terminal prompts disabled|403|401/i.test(msg)) throw new HttpError(404, "That repository wasn't found, or it's private. Only public repositories can be analysed here.");
        if (e?.killed || /timed out|timeout/i.test(msg)) throw new HttpError(413, "That repository took too long to download. Try a smaller one, or run RepoMind locally.");
        throw new HttpError(502, "Couldn't download that repository. Check the link and try again.");
      }
      const mb = await dirSizeMb(dest);
      if (mb > CONFIG.maxRepoMb) {
        await fs.rm(dest, { recursive: true, force: true });
        throw new HttpError(413, `That repository is too big for the web version (${Math.round(mb)} MB, limit ${CONFIG.maxRepoMb} MB). Run RepoMind locally for big repos.`);
      }
      const repo = { ...(await scanRepo(dest, label)), source: url.replace(/\.git$/, "") };
      shared.set(key, { repo, fetched: Date.now(), used: Date.now() });
      return repo;
    } finally { release(); inFlight.delete(key); }
  })();
  inFlight.set(key, job);
  return job;
}

/** Delete clones nobody has used for a while. */
async function cleanupClones() {
  const cutoff = Date.now() - CONFIG.cloneTtlMinutes * 60_000;
  for (const [key, c] of shared) {
    if (c.used < cutoff && !inFlight.has(key)) { shared.delete(key); await fs.rm(c.repo.root, { recursive: true, force: true }).catch(() => {}); }
  }
}
if (CONFIG.hosted) setInterval(cleanupClones, 10 * 60_000).unref();
export const hostedStats = () => ({ clones: shared.size, activeClones, queued: waiting.length });

async function listFiles(root: string, isGit: boolean): Promise<string[]> {
  if (isGit) {
    try {
      const { stdout } = await run(
        "git",
        ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        { maxBuffer: 256 * 1024 * 1024 },
      );
      return stdout.split("\0").filter((p) => p && !p.split("/").some((seg) => IGNORED_DIRS.has(seg)));
    } catch { /* fall through to manual walk */ }
  }
  const out: string[] = [];
  async function walk(dir: string) {
    if (out.length >= MAX_FILES) return;
    const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!IGNORED_DIRS.has(e.name)) await walk(rel); }
      else if (e.isFile()) out.push(rel);
    }
  }
  await walk("");
  return out;
}

export async function openRepo(input: string, opts: { remember?: boolean } = {}): Promise<Repo> {
  const trimmed = input.trim();
  if (!trimmed) throw new HttpError(400, CONFIG.hosted ? "Paste a link to a public repository." : "Enter a folder path or a git URL.");
  if (trimmed.length > 2048) throw new HttpError(400, "That path is too long.");
  // Hosted: public repos only, and the session (not this module) remembers which one a visitor opened.
  if (CONFIG.hosted) return openHosted(trimmed);
  if (/^http:\/\//.test(trimmed)) throw new HttpError(400, "Use an https:// git URL.");
  const root = isGitUrl(trimmed) ? await cloneRepo(trimmed) : path.resolve(expandHome(trimmed));

  const stat = await fs.stat(root).catch(() => null);
  if (!stat?.isDirectory()) throw new HttpError(404, `Folder not found: ${root}`);
  refuseUnsafeRoot(await fs.realpath(root));

  current = { ...(await scanRepo(root, path.basename(root))), source: isGitUrl(trimmed) ? trimmed : root };
  if (opts.remember !== false) await rememberRecent(isGitUrl(trimmed) ? trimmed : root, current.name);
  return current;
}

async function scanRepo(root: string, name: string): Promise<Repo> {
  const isGit = await fs.access(path.join(root, ".git")).then(() => true, () => false);
  let paths = await listFiles(root, isGit);
  const truncated = paths.length > MAX_FILES;
  paths = paths.slice(0, MAX_FILES).sort();

  const files: FileEntry[] = [];
  await Promise.all(
    paths.map(async (p) => {
      const s = await fs.lstat(path.join(root, p)).catch(() => null);
      if (s?.isFile()) files.push({ path: p, size: s.size });
    }),
  );
  files.sort((a, b) => a.path.localeCompare(b.path));

  return { root, name, isGit, files, openedAt: new Date().toISOString(), truncated };
}

/** Resolve a repo-relative path, refusing anything that escapes the repo root (incl. via symlinks). */
export async function safePath(rel: string): Promise<string> {
  const repo = getRepo();
  const abs = path.resolve(repo.root, rel);
  const real = await fs.realpath(abs).catch(() => null);
  const rootReal = await fs.realpath(repo.root);
  if (!real || (real !== rootReal && !real.startsWith(rootReal + path.sep))) {
    throw new HttpError(403, "Path is outside the repository.");
  }
  return real;
}

export function ext(p: string) {
  const base = p.split("/").pop() ?? p;
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
}

export function isTextCandidate(f: FileEntry) {
  return f.size <= MAX_TEXT_BYTES && !BINARY_EXT.has(ext(f.path));
}

/** Read a repo file as text; returns null for missing, binary or oversized files. */
export async function readText(rel: string): Promise<string | null> {
  const repo = getRepo();
  const abs = path.join(repo.root, rel);
  try {
    const s = await fs.stat(abs);
    if (s.size > MAX_TEXT_BYTES) return null;
    const buf = await fs.readFile(abs);
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

export function hasFile(rel: string) {
  return getRepo().files.some((f) => f.path === rel);
}

export function findFiles(pred: (p: string) => boolean) {
  return getRepo().files.filter((f) => pred(f.path));
}

interface RecentItem { input: string; name: string; at: string }

async function rememberRecent(input: string, name: string) {
  const list = await getRecent();
  const key = (s: string) => (isGitUrl(s) ? s : path.resolve(expandHome(s)));
  const next = [{ input, name, at: new Date().toISOString() }, ...list.filter((r) => key(r.input) !== key(input))].slice(0, 12);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(RECENT_FILE, JSON.stringify(next, null, 2));
}

export async function clearRecent() {
  await fs.rm(RECENT_FILE, { force: true });
}

export async function getRecent(): Promise<RecentItem[]> {
  try { return JSON.parse(await fs.readFile(RECENT_FILE, "utf8")); } catch { return []; }
}

/** Run a fixed inspection command (never anything from the repo). */
export async function tryVersion(cmd: string, args: string[]): Promise<string | null> {
  if (CONFIG.hosted) return null; // the server's tools say nothing about a visitor's machine
  try {
    const { stdout, stderr } = await run(cmd, args, { timeout: 5000 });
    const text = (stdout || stderr).trim();
    return text.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? null;
  } catch {
    return null;
  }
}

export { run };

/** A read-only view of an extracted tree (no git, files listed from disk). */
export async function snapshotRepo(root: string, name: string): Promise<Repo> {
  const paths = (await listFiles(root, false)).slice(0, MAX_FILES).sort();
  const files: FileEntry[] = [];
  await Promise.all(paths.map(async (p) => {
    const s = await fs.lstat(path.join(root, p)).catch(() => null);
    if (s?.isFile()) files.push({ path: p, size: s.size });
  }));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { root, name, isGit: false, files, openedAt: `snapshot:${root}`, truncated: paths.length >= MAX_FILES };
}
