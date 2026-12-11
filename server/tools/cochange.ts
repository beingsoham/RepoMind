// Co-change map: files that are usually committed together ("logical coupling").
// Pairs with no import link between them are "hidden coupling": a dependency graph can't see them,
// so they are the easiest to forget when making a change.
import { LRU } from "../lru.ts";
import { getRepo } from "../repo.ts";
import { history, NOISE_FILE, type Window } from "./gitlog.ts";
import { dependencyGraph } from "./graph.ts";

/** Commits touching more files than this are bulk changes (renames, formatting) and say little about coupling. */
export const MAX_FILES_PER_COMMIT = 30;

export interface Pair {
  a: string;
  b: string;
  shared: number;   // commits that changed both
  aCommits: number;
  bCommits: number;
  degree: number;   // shared / average(aCommits, bCommits), 0-100
  confAB: number;   // % of a's commits that also changed b
  confBA: number;   // % of b's commits that also changed a
  linked: boolean;  // an import edge exists between them (either direction)
}

export interface CoChangeResult {
  window: Window;
  shallow: boolean;
  commitsUsed: number;
  bulkSkipped: number;
  minShared: number;
  totalPairs: number;
  hiddenPairs: number;
  pairs: Pair[]; // strongest 300
}

const cache = new LRU<string, { pairs: Pair[]; commitsUsed: number; bulkSkipped: number; shallow: boolean; minShared: number }>(12);

async function compute(window: Window) {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}@${window}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { shallow, commits } = await history(window);
  const current = new Set(repo.files.map((f) => f.path));
  const perFile = new Map<string, number>();
  const pairCount = new Map<string, number>();
  let commitsUsed = 0, bulkSkipped = 0;

  for (const c of commits) {
    if (c.files.length > MAX_FILES_PER_COMMIT) { bulkSkipped++; continue; }
    const files = [...new Set(c.files.map((f) => f.path))].filter((p) => current.has(p) && !NOISE_FILE.test(p)).sort();
    if (files.length === 0) continue;
    commitsUsed++;
    for (const f of files) perFile.set(f, (perFile.get(f) ?? 0) + 1);
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        const k = `${files[i]}\0${files[j]}`;
        pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
      }
    }
  }

  // Small histories need a lower bar to show anything; big ones need a higher bar to cut noise.
  const minShared = commitsUsed >= 500 ? 5 : commitsUsed >= 100 ? 3 : 2;

  let linkedSet = new Set<string>();
  try {
    const graph = await dependencyGraph();
    linkedSet = new Set(graph.edges.map((e) => [e.from, e.to].sort().join("\0")));
  } catch { /* no graph → treat every pair as unlinked */ }

  const pairs: Pair[] = [];
  for (const [k, shared] of pairCount) {
    if (shared < minShared) continue;
    const [a, b] = k.split("\0");
    const aCommits = perFile.get(a)!, bCommits = perFile.get(b)!;
    pairs.push({
      a, b, shared, aCommits, bCommits,
      degree: Math.round((100 * shared) / ((aCommits + bCommits) / 2)),
      confAB: Math.round((100 * shared) / aCommits),
      confBA: Math.round((100 * shared) / bCommits),
      linked: linkedSet.has(k),
    });
  }
  pairs.sort((x, y) => y.degree - x.degree || y.shared - x.shared);
  const result = { pairs, commitsUsed, bulkSkipped, shallow, minShared };
  cache.set(key, result);
  return result;
}

export async function coChange(window: Window = "1y"): Promise<CoChangeResult> {
  const r = await compute(window);
  return {
    window, shallow: r.shallow, commitsUsed: r.commitsUsed, bulkSkipped: r.bulkSkipped, minShared: r.minShared,
    totalPairs: r.pairs.length, hiddenPairs: r.pairs.filter((p) => !p.linked).length,
    pairs: r.pairs.slice(0, 300),
  };
}

/** Files that tend to change together with `file`, strongest first. */
export async function coChangeFor(file: string, window: Window = "1y") {
  const r = await compute(window);
  const partners = r.pairs
    .filter((p) => p.a === file || p.b === file)
    .map((p) => {
      const isA = p.a === file;
      return { id: isA ? p.b : p.a, shared: p.shared, confidence: isA ? p.confAB : p.confBA, degree: p.degree, linked: p.linked };
    })
    .sort((x, y) => y.confidence - x.confidence || y.shared - x.shared);
  return { file, window, minShared: r.minShared, partners };
}
