// Who do I ask? For a file or folder: the reviewers named in CODEOWNERS, and the people who know the code best
// from git history (lines changed, recent changes count more). Says plainly when nobody active is left.
// RepoMind reads git only: it cannot see how quickly pull requests were reviewed, so it never claims to.
import { getRepo, readText, safePath, HttpError, BINARY_EXT, ext } from "../repo.ts";
import { history, NOISE_FILE } from "./gitlog.ts";
import { busFactor } from "./ownership.ts";

const HALF_LIFE_DAYS = 365;
const INACTIVE_DAYS = 180;
const BOT = /\[bot\]$|^(dependabot|renovate|github-actions|greenkeeper|snyk-bot)\b/i;

export interface CodeownersRule { pattern: string; owners: string[]; line: number }
export interface Person { name: string; share: number; commits: number; recentCommits: number; lastActive: number; active: boolean }
export interface WhoToAsk {
  path: string;
  kind: "file" | "folder";
  files: number;
  reviewers: { owners: string[]; pattern: string; source: string; line: number } | null;
  hasCodeowners: boolean;
  people: Person[];
  askFirst: Person[];
  quiet: boolean;
  activity: { commits: number; recent90: number; lastChanged: number | null; contributors: number; busFactor: number };
  notes: string[];
}

// ---------- CODEOWNERS ----------
// Matching is done segment by segment, not with a regular expression: the file is untrusted input.
const MAX_RULES = 1000;
const MAX_PATTERN = 300;

export function parseCodeowners(text: string): CodeownersRule[] {
  const rules: CodeownersRule[] = [];
  text.split("\n").forEach((raw, i) => {
    if (rules.length >= MAX_RULES) return;
    const line = raw.replace(/\r$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("[") || line.startsWith("^[")) return; // sections are GitLab-only
    const parts = line.replace(/\s+#.*$/, "").split(/\s+/);
    const pattern = parts[0];
    if (!pattern || pattern.length > MAX_PATTERN) return;
    rules.push({ pattern, owners: parts.slice(1).filter((o) => /^(@[\w./-]+|[^\s@]+@[^\s@]+)$/.test(o)), line: i + 1 });
  });
  return rules;
}

/** `*` and `?` inside one path segment. Linear-time two-pointer match. */
function segMatch(p: string, s: string): boolean {
  let pi = 0, si = 0, star = -1, mark = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === "?" || p[pi] === s[si])) { pi++; si++; }
    else if (pi < p.length && p[pi] === "*") { star = pi++; mark = si; }
    else if (star >= 0) { pi = star + 1; si = ++mark; }
    else return false;
  }
  while (pi < p.length && p[pi] === "*") pi++;
  return pi === p.length;
}

/** Segments with `**` matching any number of whole segments. */
function globMatch(pat: string[], segs: string[]): boolean {
  const memo = new Map<number, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = i * 100_000 + j;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let r: boolean;
    if (i === pat.length) r = j === segs.length;
    else if (pat[i] === "**") r = go(i + 1, j) || (j < segs.length && go(i, j + 1));
    else r = j < segs.length && segMatch(pat[i], segs[j]) && go(i + 1, j + 1);
    memo.set(key, r);
    return r;
  };
  return go(0, 0);
}

export function ownersFor(rules: CodeownersRule[], file: string): CodeownersRule | null {
  const segs = file.split("/").filter(Boolean).slice(0, 40);
  let found: CodeownersRule | null = null;
  for (const rule of rules) {
    let pat = rule.pattern;
    const dirOnly = pat.endsWith("/");
    const anchored = pat.startsWith("/") || pat.replace(/\/$/, "").includes("/");
    pat = pat.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!pat) continue;
    const ps = pat.split("/").slice(0, 30);
    if (!anchored) ps.unshift("**");
    // The rule applies to the entry itself, or to anything inside a matching folder.
    for (let k = 1; k <= segs.length; k++) {
      if (dirOnly && k === segs.length) break;
      if (globMatch(ps, segs.slice(0, k))) { found = rule; break; }
    }
  }
  return found;
}

const CODEOWNERS_PATHS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", ".gitlab/CODEOWNERS"];
export async function loadCodeowners(): Promise<{ source: string; rules: CodeownersRule[] } | null> {
  const repo = getRepo();
  for (const p of CODEOWNERS_PATHS) {
    if (!repo.files.some((f) => f.path === p)) continue;
    const text = await readText(p);
    if (text) return { source: p, rules: parseCodeowners(text) };
  }
  return null;
}

// ---------- people ----------
export function cleanPath(input: string) {
  return input.replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/+$/, "").trim();
}

export async function whoToAsk(input: string): Promise<WhoToAsk> {
  const repo = getRepo();
  const p = cleanPath(String(input ?? ""));
  if (!p) throw new HttpError(400, "Give a file or folder path.");
  if (p.length > 500) throw new HttpError(400, "That path is too long.");
  if (p.split("/").some((seg) => seg === "..")) throw new HttpError(400, "That path isn't in the repository.");
  const isFile = repo.files.some((f) => f.path === p);
  const inScope = isFile ? [p] : repo.files.map((f) => f.path).filter((f) => f.startsWith(p + "/"));
  if (!inScope.length) throw new HttpError(404, "That path isn't in the repository.");
  await safePath(p); // refuses symlinks that lead outside the repository
  const scope = new Set(inScope);

  const co = await loadCodeowners();
  const rule = co ? ownersFor(co.rules, isFile ? p : `${p}/x`) : null;
  const reviewers = co && rule && rule.owners.length ? { owners: rule.owners, pattern: rule.pattern, source: co.source, line: rule.line } : null;

  const notes: string[] = [];
  let people: Person[] = [];
  let activity = { commits: 0, recent90: 0, lastChanged: null as number | null, contributors: 0, busFactor: 0 };
  if (!repo.isGit) {
    notes.push("This folder has no git history, so RepoMind can't tell who knows this code.");
  } else {
    const { shallow, commits } = await history("all");
    if (shallow) notes.push("This is a shallow clone, so older history is missing. Names may be incomplete.");
    const now = Math.floor(Date.now() / 1000);
    const weight = new Map<string, number>();
    const stat = new Map<string, { commits: number; recent: number; last: number }>();
    let total = 0, recent90 = 0, last: number | null = null;
    for (const c of commits) {
      if (BOT.test(c.author)) continue;
      let lines = 0;
      for (const f of c.files) {
        if (!scope.has(f.path) || NOISE_FILE.test(f.path) || BINARY_EXT.has(ext(f.path))) continue;
        lines += f.added + f.removed;
      }
      if (!lines) continue;
      const w = lines * Math.pow(0.5, (now - c.at) / (HALF_LIFE_DAYS * 86400));
      weight.set(c.author, (weight.get(c.author) ?? 0) + w);
      const s = stat.get(c.author) ?? { commits: 0, recent: 0, last: 0 };
      s.commits++; s.last = Math.max(s.last, c.at);
      if (now - c.at <= 90 * 86400) { s.recent++; recent90++; }
      stat.set(c.author, s);
      total++;
      last = Math.max(last ?? 0, c.at);
    }
    const sum = [...weight.values()].reduce((a, b) => a + b, 0);
    people = [...weight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, w]) => {
      const s = stat.get(name)!;
      return { name, share: sum ? Math.round((100 * w) / sum) : 0, commits: s.commits, recentCommits: s.recent, lastActive: s.last, active: now - s.last <= INACTIVE_DAYS * 86400 };
    });
    activity = { commits: total, recent90, lastChanged: last, contributors: weight.size, busFactor: busFactor([...weight.values()]) };
    if (!people.length) notes.push("No commits touch this path in the history RepoMind can read.");
  }

  const askFirst = people.filter((x) => x.active).slice(0, 3);
  const quiet = people.length > 0 && askFirst.length === 0;
  if (quiet) notes.push("Everyone who knows this code has been quiet for six months or more. Open an issue or discussion instead of messaging one person.");
  if (!co) notes.push("This repository has no CODEOWNERS file, so the names above come from git history only.");
  notes.push("RepoMind reads git history only: it can't see how fast reviews happen or who is free right now.");

  return { path: p, kind: isFile ? "file" : "folder", files: inScope.length, reviewers, hasCodeowners: Boolean(co), people, askFirst, quiet, activity, notes };
}
