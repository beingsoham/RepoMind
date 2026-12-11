// Hotspots: files that change often AND are large. These are where bugs and effort concentrate
// (change frequency × size, the classic "code as a crime scene" heuristic). Built from `git log`.
import { getRepo, readText, run, HttpError } from "../repo.ts";
import { languageOf } from "./languages.ts";

export type Window = "90d" | "1y" | "all";
const WINDOW_DAYS: Record<Window, number | null> = { "90d": 90, "1y": 365, all: null };

// Files that churn for mechanical reasons, not because the code is hard.
const NOISE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock|CHANGELOG(\.md)?)$/i;
const DATA_LANGS = new Set(["Markdown", "reStructuredText", "TeX", "JSON", "YAML", "TOML", "XML", "INI"]);

export interface Hotspot {
  path: string;
  commits: number;
  added: number;
  removed: number;
  authors: number;
  topAuthor: string;
  lastChanged: number; // unix seconds
  lines: number;
  score: number; // 0-100
  kind: "code" | "other";
}
export interface HotspotsResult {
  window: Window;
  shallow: boolean;
  commits: number;
  authors: number;
  firstCommit: number | null;
  lastCommit: number | null;
  weekly: { week: number; commits: number }[]; // last 52 weeks, oldest first
  files: Hotspot[];
}

interface Acc { commits: number; added: number; removed: number; authors: Map<string, number>; last: number }

const cache = new Map<string, HotspotsResult>();

export async function hotspots(window: Window = "1y"): Promise<HotspotsResult> {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "Hotspots need git history, and this folder is not a git repository.");
  const key = `${repo.root}@${repo.openedAt}@${window}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const shallow = (await run("git", ["-C", repo.root, "rev-parse", "--is-shallow-repository"]).catch(() => ({ stdout: "false" }))).stdout.trim() === "true";

  // Record separator \x1e starts each commit; header fields split by \x1f; then numstat lines.
  const args = ["-C", repo.root, "-c", "core.quotePath=false", "log", "--no-merges", "--no-renames", "--numstat", "--format=%x1e%at%x1f%aN"];
  // No --since: git stops walking at the first commit older than the cutoff, which silently drops
  // newer commits that sit behind out-of-order dates (rebases, cherry-picks). Filter by date below instead.
  let stdout = "";
  try {
    ({ stdout } = await run("git", args, { maxBuffer: 512 * 1024 * 1024, timeout: 120_000 }));
  } catch (e: any) {
    if (/does not have any commits/.test(e.stderr ?? "")) stdout = "";
    else throw e;
  }

  const current = new Set(repo.files.map((f) => f.path));
  const acc = new Map<string, Acc>();
  const allAuthors = new Set<string>();
  const now = Math.floor(Date.now() / 1000);
  const cutoff = WINDOW_DAYS[window] === null ? -Infinity : now - WINDOW_DAYS[window]! * 24 * 3600;
  const WEEK = 7 * 24 * 3600;
  const weekly = new Array(52).fill(0);
  let commits = 0, first: number | null = null, last: number | null = null;

  for (const record of stdout.split("\x1e")) {
    if (!record.trim()) continue;
    const [header, ...rest] = record.split("\n");
    const [ts, author] = header.split("\x1f");
    const at = Number(ts);
    if (!Number.isFinite(at) || at < cutoff) continue;
    commits++;
    allAuthors.add(author);
    first = first === null ? at : Math.min(first, at);
    last = last === null ? at : Math.max(last, at);
    const age = Math.floor((now - at) / WEEK);
    if (age >= 0 && age < 52) weekly[51 - age]++;

    for (const line of rest) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m || !current.has(m[3])) continue; // only files that still exist
      const a = acc.get(m[3]) ?? { commits: 0, added: 0, removed: 0, authors: new Map(), last: 0 };
      a.commits++;
      a.added += m[1] === "-" ? 0 : Number(m[1]);
      a.removed += m[2] === "-" ? 0 : Number(m[2]);
      a.authors.set(author, (a.authors.get(author) ?? 0) + 1);
      a.last = Math.max(a.last, at);
      acc.set(m[3], a);
    }
  }

  // Size only matters for the most-changed files; read those.
  const ranked = [...acc.entries()].sort((x, y) => y[1].commits - x[1].commits).slice(0, 400);
  const files: Hotspot[] = [];
  for (const [p, a] of ranked) {
    const lang = languageOf(p);
    const kind: Hotspot["kind"] = lang && !DATA_LANGS.has(lang) && !NOISE.test(p) ? "code" : "other";
    const text = kind === "code" ? await readText(p) : null;
    const top = [...a.authors.entries()].sort((x, y) => y[1] - x[1])[0];
    files.push({
      path: p, commits: a.commits, added: a.added, removed: a.removed,
      authors: a.authors.size, topAuthor: top?.[0] ?? "", lastChanged: a.last,
      lines: text ? text.split("\n").length : 0, score: 0, kind,
    });
  }

  // Score = normalised change frequency × normalised (log) size. Non-code files score on frequency alone, halved.
  const maxCommits = Math.max(1, ...files.map((f) => f.commits));
  const maxSize = Math.log1p(Math.max(1, ...files.map((f) => f.lines)));
  for (const f of files) {
    const freq = f.commits / maxCommits;
    f.score = Math.round(100 * (f.kind === "code" ? freq * (Math.log1p(f.lines) / maxSize) : freq * 0.5));
  }
  files.sort((x, y) => y.score - x.score || y.commits - x.commits);

  const weekStart = now - (now % WEEK);
  const result: HotspotsResult = {
    window, shallow, commits, authors: allAuthors.size, firstCommit: first, lastCommit: last,
    weekly: weekly.map((c, i) => ({ week: weekStart - (51 - i) * WEEK, commits: c })),
    files,
  };
  cache.clear();
  cache.set(key, result);
  return result;
}
