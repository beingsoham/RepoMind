// Shared git history reader for history-based tools (Hotspots, Co-change, …).
// Reads the full log once per opened repo and filters by date in code: `git log --since` stops at the
// first commit older than the cutoff, silently dropping newer commits behind out-of-order dates.
import { LRU } from "../lru.ts";
import { getRepo, run, HttpError } from "../repo.ts";

export type Window = "90d" | "1y" | "all";
export const WINDOWS: Window[] = ["90d", "1y", "all"];
const WINDOW_DAYS: Record<Window, number | null> = { "90d": 90, "1y": 365, all: null };

/** Files that churn for mechanical reasons, not because the code is hard. */
export const NOISE_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock|CHANGELOG(\.md)?)$/i;

export interface FileChange { path: string; added: number; removed: number }
export interface Commit { at: number; author: string; files: FileChange[] }
export interface History { shallow: boolean; commits: Commit[] }

const cached = new LRU<string, History>(8);

async function readAll(): Promise<History> {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "This tool needs git history, and this folder is not a git repository.");
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cached.get(key);
  if (hit) return hit;

  const shallow = (await run("git", ["-C", repo.root, "rev-parse", "--is-shallow-repository"]).catch(() => ({ stdout: "false" }))).stdout.trim() === "true";
  // \x1e starts each commit; header fields are split by \x1f; numstat lines follow.
  const args = ["-C", repo.root, "-c", "core.quotePath=false", "log", "--no-merges", "--no-renames", "--numstat", "--format=%x1e%at%x1f%aN"];
  let stdout = "";
  try {
    ({ stdout } = await run("git", args, { maxBuffer: 512 * 1024 * 1024, timeout: 120_000 }));
  } catch (e: any) {
    if (!/does not have any commits/.test(e.stderr ?? "")) throw e;
  }

  const commits: Commit[] = [];
  for (const record of stdout.split("\x1e")) {
    if (!record.trim()) continue;
    const [header, ...rest] = record.split("\n");
    const [ts, author] = header.split("\x1f");
    const at = Number(ts);
    if (!Number.isFinite(at)) continue;
    const files: FileChange[] = [];
    for (const line of rest) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (m) files.push({ path: m[3], added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
    }
    commits.push({ at, author, files });
  }
  const history = { shallow, commits };
  cached.set(key, history);
  return history;
}

/** Commits within the time window (newest first, as git returns them). */
export async function history(window: Window): Promise<History> {
  const all = await readAll();
  const days = WINDOW_DAYS[window];
  if (days === null) return all;
  const cutoff = Math.floor(Date.now() / 1000) - days * 24 * 3600;
  return { shallow: all.shallow, commits: all.commits.filter((c) => c.at >= cutoff) };
}
