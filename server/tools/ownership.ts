// Ownership: who knows each part of the code, and where knowledge is concentrated in one person.
// Knowledge = lines a person changed in a file, weighted by recency (half-life 1 year), from git history.
// That's fast for whole repos; exact line ownership for a single file comes from `git blame` on demand.
import { LRU } from "../lru.ts";
import path from "node:path";
import { getRepo, run, safePath, HttpError, BINARY_EXT, ext } from "../repo.ts";
import { history, NOISE_FILE } from "./gitlog.ts";

const HALF_LIFE_DAYS = 365;
const INACTIVE_DAYS = 180;
const BOT = /\[bot\]$|^(dependabot|renovate|github-actions|greenkeeper|snyk-bot)\b/i;

export interface Share { author: string; share: number } // 0-100
export interface FileOwnership { path: string; owners: Share[]; busFactor: number; authors: number }
export interface AreaOwnership {
  dir: string;
  files: number;
  owners: Share[];
  busFactor: number;
  topOwnerInactive: boolean;
}
export interface Author {
  name: string;
  share: number;       // of all knowledge in the repo, 0-100
  filesOwned: number;  // files where they are the top owner
  commits: number;
  lastActive: number;  // unix seconds
  inactive: boolean;
}
export interface OwnershipResult {
  shallow: boolean;
  authors: Author[];
  areas: AreaOwnership[];
  files: FileOwnership[];
  risks: { kind: "single-owner" | "inactive-owner" | "many-single-owners"; dir: string; files: number; owner: string; detail: string }[];
  botsIgnored: number;
}

/** Smallest number of people who together hold at least half the knowledge. */
export function busFactor(weights: number[]) {
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return 0;
  let acc = 0, n = 0;
  for (const w of [...weights].sort((a, b) => b - a)) {
    acc += w; n++;
    if (acc >= total / 2) break;
  }
  return n;
}

function shares(m: Map<string, number>, limit = 5): Share[] {
  const total = [...m.values()].reduce((s, w) => s + w, 0) || 1;
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([author, w]) => ({ author, share: Math.round((100 * w) / total) }));
}

const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

const cache = new LRU<string, OwnershipResult>(8);

export async function ownership(): Promise<OwnershipResult> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { shallow, commits } = await history("all");
  const current = new Set(repo.files.map((f) => f.path));
  const now = Math.floor(Date.now() / 1000);
  const perFile = new Map<string, Map<string, number>>();
  const authorStats = new Map<string, { commits: number; last: number }>();
  const bots = new Set<string>();

  for (const c of commits) {
    if (BOT.test(c.author)) { bots.add(c.author); continue; }
    const s = authorStats.get(c.author) ?? { commits: 0, last: 0 };
    s.commits++; s.last = Math.max(s.last, c.at);
    authorStats.set(c.author, s);
    const weight = Math.pow(0.5, (now - c.at) / (HALF_LIFE_DAYS * 86400));
    for (const f of c.files) {
      // Images, fonts and other binaries carry no "knowledge"; lockfiles are mechanical.
      if (!current.has(f.path) || NOISE_FILE.test(f.path) || BINARY_EXT.has(ext(f.path)) || f.added + f.removed === 0) continue;
      const lines = f.added + f.removed;
      const m = perFile.get(f.path) ?? new Map<string, number>();
      add(m, c.author, lines * weight);
      perFile.set(f.path, m);
    }
  }

  const isInactive = (a: string) => now - (authorStats.get(a)?.last ?? 0) > INACTIVE_DAYS * 86400;

  // Files
  const files: FileOwnership[] = [...perFile.entries()].map(([p, m]) => ({
    path: p, owners: shares(m, 3), busFactor: busFactor([...m.values()]), authors: m.size,
  }));

  // Areas: every directory up to two levels deep, plus the repo root bucket.
  const areaKnowledge = new Map<string, Map<string, number>>();
  const areaFiles = new Map<string, number>();
  for (const [p, m] of perFile) {
    const parts = p.split("/");
    const dirs = parts.length === 1 ? ["(root)"] : [parts[0], ...(parts.length > 2 ? [`${parts[0]}/${parts[1]}`] : [])];
    for (const d of dirs) {
      const am = areaKnowledge.get(d) ?? new Map<string, number>();
      for (const [a, w] of m) add(am, a, w);
      areaKnowledge.set(d, am);
      areaFiles.set(d, (areaFiles.get(d) ?? 0) + 1);
    }
  }
  const areas: AreaOwnership[] = [...areaKnowledge.entries()]
    .map(([dir, m]) => {
      const owners = shares(m, 4);
      return { dir, files: areaFiles.get(dir)!, owners, busFactor: busFactor([...m.values()]), topOwnerInactive: owners[0] ? isInactive(owners[0].author) : false };
    })
    .sort((a, b) => b.files - a.files || a.dir.localeCompare(b.dir));

  // Authors
  const total = new Map<string, number>();
  const owned = new Map<string, number>();
  for (const [, m] of perFile) {
    for (const [a, w] of m) add(total, a, w);
    const top = [...m.entries()].sort((x, y) => y[1] - x[1])[0];
    if (top) add(owned, top[0], 1);
  }
  const grand = [...total.values()].reduce((s, w) => s + w, 0) || 1;
  const authors: Author[] = [...authorStats.entries()]
    .map(([name, s]) => ({
      name, share: Math.round((1000 * (total.get(name) ?? 0)) / grand) / 10,
      filesOwned: owned.get(name) ?? 0, commits: s.commits, lastActive: s.last, inactive: isInactive(name),
    }))
    .sort((a, b) => b.share - a.share || b.commits - a.commits);

  // Risks: sizeable areas that depend on one person, or whose main owner has gone quiet.
  const risks: OwnershipResult["risks"] = [];
  const teamSize = authors.filter((a) => !a.inactive).length;
  for (const a of areas) {
    const owner = a.owners[0];
    if (!owner || a.files < 3) continue;
    if (a.topOwnerInactive && owner.share >= 40) {
      const days = Math.round((now - (authorStats.get(owner.author)?.last ?? 0)) / 86400);
      risks.push({ kind: "inactive-owner", dir: a.dir, files: a.files, owner: owner.author, detail: `${owner.author} holds ${owner.share}% and hasn't committed in ${days} days` });
    } else if (a.busFactor === 1 && owner.share >= 70 && teamSize > 1) {
      risks.push({ kind: "single-owner", dir: a.dir, files: a.files, owner: owner.author, detail: `${owner.author} holds ${owner.share}% of the knowledge` });
    }
  }
  // Collapse sibling sub-folders flagged for the same reason (e.g. one translator per locales/xx-XX)
  // into one entry for the parent, so a handful of real risks aren't buried.
  const byParent = new Map<string, typeof risks>();
  for (const r of risks) if (r.dir.includes("/")) {
    const parent = r.dir.split("/")[0];
    byParent.set(parent, [...(byParent.get(parent) ?? []), r]);
  }
  for (const [parent, group] of byParent) {
    const parentFlagged = risks.some((r) => r.dir === parent);
    if (!parentFlagged && group.length < 3) continue;
    for (const g of group) risks.splice(risks.indexOf(g), 1); // the parent entry already covers them
    if (parentFlagged) continue;
    const owners = [...new Set(group.map((g) => g.owner))];
    risks.push({
      kind: "many-single-owners", dir: parent, files: group.reduce((sum, g) => sum + g.files, 0), owner: owners[0],
      detail: owners.length === 1
        ? `${group.length} sub-folders all rely on ${owners[0]}`
        : `${group.length} sub-folders each rely on one person (${owners.length} different people)`,
    });
  }
  risks.sort((x, y) => Number(y.kind === "inactive-owner") - Number(x.kind === "inactive-owner") || y.files - x.files);

  const result: OwnershipResult = { shallow, authors, areas, files, risks, botsIgnored: bots.size };
  cache.set(key, result);
  return result;
}

/** Exact current line ownership of one file, from `git blame`. */
export async function blameFile(rel: string) {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "Blame needs a git repository.");
  await safePath(rel); // refuses paths outside the repo
  const posix = rel.split(path.sep).join("/");
  let stdout = "";
  try {
    ({ stdout } = await run("git", ["-C", repo.root, "blame", "--line-porcelain", "-w", "HEAD", "--", posix], { maxBuffer: 256 * 1024 * 1024, timeout: 30_000 }));
  } catch (e: any) {
    if (/no such path|does not exist/i.test(e.stderr ?? "")) throw new HttpError(404, "That file isn't committed yet, so it has no blame.");
    throw e;
  }
  const lines = new Map<string, number>();
  const last = new Map<string, number>();
  let author = "", time = 0, total = 0;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("author ")) author = line.slice(7);
    else if (line.startsWith("author-time ")) time = Number(line.slice(12));
    else if (line.startsWith("\t")) {
      add(lines, author, 1); total++;
      last.set(author, Math.max(last.get(author) ?? 0, time));
    }
  }
  return {
    path: posix,
    totalLines: total,
    authors: [...lines.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, n]) => ({ name, lines: n, share: total ? Math.round((100 * n) / total) : 0, lastTouched: last.get(name) ?? 0 })),
  };
}
