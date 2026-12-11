// Holds the currently opened repository and lists its files.
// RepoMind never executes code from the repository: it only reads files
// and runs a fixed set of inspection commands (git, rg).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";

const run = promisify(execFile);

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
  if (!trimmed) throw new HttpError(400, "Enter a folder path or a git URL.");
  if (trimmed.length > 2048) throw new HttpError(400, "That path is too long.");
  if (/^http:\/\//.test(trimmed)) throw new HttpError(400, "Use an https:// git URL.");
  const root = isGitUrl(trimmed) ? await cloneRepo(trimmed) : path.resolve(expandHome(trimmed));

  const stat = await fs.stat(root).catch(() => null);
  if (!stat?.isDirectory()) throw new HttpError(404, `Folder not found: ${root}`);
  refuseUnsafeRoot(await fs.realpath(root));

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

  current = { root, name: path.basename(root), isGit, files, openedAt: new Date().toISOString(), truncated };
  if (opts.remember !== false) await rememberRecent(isGitUrl(trimmed) ? trimmed : root, current.name);
  return current;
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
