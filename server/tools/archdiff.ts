// Architecture Diff: what changed structurally between two commits (or a commit and the working tree):
// files, internal imports, cycles, external packages, tech stack, environment variables, hub files.
// Old commits are read with `git archive` into a temp folder: read-only, no checkout, no hooks.
import { CONFIG } from "../config.ts";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getRepo, run, snapshotRepo, withRepo, HttpError, type Repo } from "../repo.ts";
import { dependencyGraph, type Graph } from "./graph.ts";
import { stack } from "./stack.ts";
import { envMap } from "./env.ts";
import { apiRoutes } from "./routes.ts";

export const WORKTREE = "WORKTREE";

const REF_OK = /^[\w./~^@{}+-]{1,200}$/;

export async function resolveRef(ref: string): Promise<{ sha: string; label: string }> {
  const repo = getRepo();
  if (!REF_OK.test(ref) || ref.startsWith("-")) throw new HttpError(400, `Not a valid git ref: ${ref}`);
  try {
    const { stdout } = await run("git", ["-C", repo.root, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
    const sha = stdout.trim();
    const { stdout: subj } = await run("git", ["-C", repo.root, "log", "-1", "--format=%s", sha]);
    const short = sha.slice(0, 7);
    const name = sha.startsWith(ref) ? short : `${ref} · ${short}`;
    return { sha, label: `${name} · ${subj.trim().slice(0, 60)}` };
  } catch {
    throw new HttpError(404, `Unknown commit or branch: ${ref}`);
  }
}

// ---------- Snapshots (temp folders holding a commit's files) ----------

const snapshots = new Map<string, { dir: string; repo: Repo }>();
const MAX_SNAPSHOTS = CONFIG.hosted ? 12 : 3;

async function extract(sha: string): Promise<Repo> {
  const repo = getRepo();
  const key = `${repo.root}@${sha}`;
  const hit = snapshots.get(key);
  if (hit) return hit.repo;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-snap-"));
  await new Promise<void>((resolve, reject) => {
    const git = spawn("git", ["-C", repo.root, "archive", "--format=tar", sha], { stdio: ["ignore", "pipe", "pipe"] });
    const tar = spawn("tar", ["-x", "-C", dir, "--no-same-owner", "--no-same-permissions"], { stdio: ["pipe", "ignore", "pipe"] });
    git.stdout.pipe(tar.stdin);
    let err = "";
    git.stderr.on("data", (d) => (err += d));
    tar.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => { git.kill(); tar.kill(); reject(new Error("Extracting the commit took too long.")); }, 120_000);
    tar.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`Could not extract commit: ${err.slice(0, 200)}`)); });
    git.on("error", reject);
    tar.on("error", reject);
  });

  const snap = await snapshotRepo(dir, `${repo.name}@${sha.slice(0, 7)}`);
  snapshots.set(key, { dir, repo: snap });
  // Evict the oldest snapshots and delete their folders.
  while (snapshots.size > MAX_SNAPSHOTS) {
    const [oldKey, old] = snapshots.entries().next().value!;
    snapshots.delete(oldKey);
    await fs.rm(old.dir, { recursive: true, force: true }).catch(() => {});
  }
  return snap;
}

export async function cleanupSnapshots() {
  for (const { dir } of snapshots.values()) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  snapshots.clear();
}
// Remove temp folders when the server stops.
process.once("exit", () => { for (const { dir } of snapshots.values()) try { rmSync(dir, { recursive: true, force: true }); } catch {} });

// ---------- Analysis of one side ----------

interface Side { label: string; graph: Graph; techs: string[]; env: string[]; routes: string[] }

async function collect(): Promise<Omit<Side, "label">> {
  const graph = await dependencyGraph();
  const st = await stack();
  const env = await envMap();
  const rt = await apiRoutes();
  return {
    graph,
    techs: st.technologies.map((t) => t.name),
    env: env.variables.filter((v) => !v.provided).map((v) => v.name),
    routes: [...new Set(rt.routes.map((r) => `${r.method} ${r.path}`))],
  };
}

async function analyse(ref: string): Promise<Side> {
  if (ref === WORKTREE) {
    return { label: "Working tree (as opened)", ...(await collect()) };
  }
  const { sha, label } = await resolveRef(ref);
  const snap = await extract(sha);
  return withRepo(snap, async () => ({ label, ...(await collect()) }));
}

// ---------- Diff ----------

const setDiff = <T>(a: Set<T>, b: Set<T>) => [...b].filter((x) => !a.has(x));
const cycleKey = (c: string[]) => [...c].sort().join(" → ");

export interface ArchDiff {
  base: string;
  head: string;
  files: { added: string[]; removed: string[] };
  edges: { added: { from: string; to: string }[]; removed: { from: string; to: string }[] };
  cycles: { added: string[][]; resolved: string[][] };
  packages: { added: { name: string; uses: number }[]; removed: string[] };
  stack: { added: string[]; removed: string[] };
  env: { added: string[]; removed: string[] };
  routes: { added: string[]; removed: string[] };
  hubs: { id: string; before: number; after: number }[];
  summary: { filesAdded: number; filesRemoved: number; edgesAdded: number; edgesRemoved: number; newCycles: number; resolvedCycles: number; newPackages: number; removedPackages: number; routesAdded: number; routesRemoved: number };
}

export async function archDiff(baseRef: string, headRef: string): Promise<ArchDiff> {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "Architecture Diff needs a git repository.");
  if (baseRef === headRef) throw new HttpError(400, "Pick two different versions to compare.");

  const base = await analyse(baseRef);
  const head = await analyse(headRef);

  const nodes = (g: Graph) => new Set(g.nodes.filter((n) => n.lang !== "pkg").map((n) => n.id));
  const edgeSet = (g: Graph) => new Set(g.edges.filter((e) => e.kind === "import").map((e) => `${e.from}\0${e.to}`));
  const [nb, nh, eb, eh] = [nodes(base.graph), nodes(head.graph), edgeSet(base.graph), edgeSet(head.graph)];
  const toEdge = (k: string) => { const [from, to] = k.split("\0"); return { from, to }; };

  const cb = new Map(base.graph.cycles.map((c) => [cycleKey(c), c]));
  const ch = new Map(head.graph.cycles.map((c) => [cycleKey(c), c]));
  const extB = new Map(base.graph.external.map((e) => [e.name, e.count]));
  const extH = new Map(head.graph.external.map((e) => [e.name, e.count]));

  const inB = new Map(base.graph.nodes.map((n) => [n.id, n.importedBy]));
  const hubs = head.graph.nodes
    .map((n) => ({ id: n.id, before: inB.get(n.id) ?? 0, after: n.importedBy }))
    .filter((h) => h.after !== h.before && Math.max(h.after, h.before) >= 3)
    .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before))
    .slice(0, 12);

  const filesAdded = setDiff(nb, nh).sort(), filesRemoved = setDiff(nh, nb).sort();
  const edgesAdded = setDiff(eb, eh).map(toEdge), edgesRemoved = setDiff(eh, eb).map(toEdge);
  const newCycles = [...ch.keys()].filter((k) => !cb.has(k)).map((k) => ch.get(k)!);
  const resolved = [...cb.keys()].filter((k) => !ch.has(k)).map((k) => cb.get(k)!);
  const pkgAdded = [...extH.keys()].filter((n) => !extB.has(n)).map((name) => ({ name, uses: extH.get(name)! })).sort((a, b) => b.uses - a.uses);
  const pkgRemoved = [...extB.keys()].filter((n) => !extH.has(n)).sort();
  const byPath = (a: string, b: string) => a.slice(a.indexOf(" ")).localeCompare(b.slice(b.indexOf(" "))) || a.localeCompare(b);
  const routesAdded = setDiff(new Set(base.routes), new Set(head.routes)).sort(byPath);
  const routesRemoved = setDiff(new Set(head.routes), new Set(base.routes)).sort(byPath);

  return {
    base: base.label,
    head: head.label,
    files: { added: filesAdded.slice(0, 300), removed: filesRemoved.slice(0, 300) },
    edges: { added: edgesAdded.slice(0, 300), removed: edgesRemoved.slice(0, 300) },
    cycles: { added: newCycles, resolved },
    packages: { added: pkgAdded, removed: pkgRemoved },
    stack: { added: setDiff(new Set(base.techs), new Set(head.techs)).sort(), removed: setDiff(new Set(head.techs), new Set(base.techs)).sort() },
    env: { added: setDiff(new Set(base.env), new Set(head.env)).sort(), removed: setDiff(new Set(head.env), new Set(base.env)).sort() },
    routes: { added: routesAdded, removed: routesRemoved },
    hubs,
    summary: {
      filesAdded: filesAdded.length, filesRemoved: filesRemoved.length,
      edgesAdded: edgesAdded.length, edgesRemoved: edgesRemoved.length,
      newCycles: newCycles.length, resolvedCycles: resolved.length,
      newPackages: pkgAdded.length, removedPackages: pkgRemoved.length,
      routesAdded: routesAdded.length, routesRemoved: routesRemoved.length,
    },
  };
}

/** Branches, tags and recent commits to pick from. */
export async function refs() {
  const repo = getRepo();
  if (!repo.isGit) throw new HttpError(400, "Architecture Diff needs a git repository.");
  const lines = async (args: string[]) => (await run("git", ["-C", repo.root, ...args]).catch(() => ({ stdout: "" }))).stdout.split("\n").filter(Boolean);
  const [branches, tags, commits, current] = await Promise.all([
    lines(["for-each-ref", "--sort=-committerdate", "--format=%(refname)\x1f%(refname:short)", "refs/heads", "refs/remotes"]),
    lines(["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)", "--count=30", "refs/tags"]),
    lines(["log", "-40", "--format=%h\x1f%s\x1f%ar"]),
    lines(["rev-parse", "--abbrev-ref", "HEAD"]),
  ]);
  return {
    current: current[0] ?? "HEAD",
    // Skip symbolic remote HEADs (refs/remotes/origin/HEAD shortens to just "origin").
    branches: branches.filter((l) => !l.split("\x1f")[0].endsWith("/HEAD")).map((l) => l.split("\x1f")[1]).slice(0, 40),
    tags,
    commits: commits.map((l) => { const [sha, subject, when] = l.split("\x1f"); return { sha, subject, when }; }),
  };
}
