// Hotspots: files that change often AND are large. These are where bugs and effort concentrate
// (change frequency × size, the classic "code as a crime scene" heuristic). Built from `git log`.
import { LRU } from "../lru.ts";
import { getRepo, readText } from "../repo.ts";
import { history, NOISE_FILE, type Window } from "./gitlog.ts";
import { languageOf } from "./languages.ts";

export type { Window };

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

const cache = new LRU<string, HotspotsResult>(12);

export async function hotspots(window: Window = "1y"): Promise<HotspotsResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}@${window}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { shallow, commits: log } = await history(window);
  const current = new Set(repo.files.map((f) => f.path));
  const acc = new Map<string, Acc>();
  const allAuthors = new Set<string>();
  const now = Math.floor(Date.now() / 1000);
  const WEEK = 7 * 24 * 3600;
  const weekly = new Array(52).fill(0);
  let commits = 0, first: number | null = null, last: number | null = null;

  for (const c of log) {
    commits++;
    allAuthors.add(c.author);
    first = first === null ? c.at : Math.min(first, c.at);
    last = last === null ? c.at : Math.max(last, c.at);
    const age = Math.floor((now - c.at) / WEEK);
    if (age >= 0 && age < 52) weekly[51 - age]++;
    for (const f of c.files) {
      if (!current.has(f.path)) continue; // only files that still exist
      const a = acc.get(f.path) ?? { commits: 0, added: 0, removed: 0, authors: new Map(), last: 0 };
      a.commits++;
      a.added += f.added;
      a.removed += f.removed;
      a.authors.set(c.author, (a.authors.get(c.author) ?? 0) + 1);
      a.last = Math.max(a.last, c.at);
      acc.set(f.path, a);
    }
  }

  // Size only matters for the most-changed files; read those.
  const ranked = [...acc.entries()].sort((x, y) => y[1].commits - x[1].commits).slice(0, 400);
  const files: Hotspot[] = [];
  for (const [p, a] of ranked) {
    const lang = languageOf(p);
    const kind: Hotspot["kind"] = lang && !DATA_LANGS.has(lang) && !NOISE_FILE.test(p) ? "code" : "other";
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
  cache.set(key, result);
  return result;
}
