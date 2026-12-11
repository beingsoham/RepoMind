// Vulnerable Dependencies: known vulnerabilities in the packages your lockfiles pin, via osv-scanner.
// Privacy modes:
//   offline  – match against a locally cached OSV database; nothing leaves the machine.
//   download – fetch/refresh that public database first (only ecosystem names are revealed).
//   online   – ask the osv.dev API; package names and versions are sent (never your code).
// Call analysis is always off: for Rust it would run the repo's build scripts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getRepo, run, HttpError, IGNORED_DIRS } from "../repo.ts";
import { findBinary } from "./secrets.ts";

export type VulnMode = "offline" | "download" | "online";
export type Severity = "critical" | "high" | "medium" | "low" | "unknown";

export interface VulnGroup {
  id: string;
  aliases: string[];
  summary: string;
  severity: Severity;
  score: number | null;
  fixedIn: string | null;
  url: string;
}
export interface VulnPackage { name: string; version: string; ecosystem: string; source: string; vulns: VulnGroup[]; fix: string | null }
export interface VulnResult {
  mode: VulnMode;
  needsDownload: boolean;
  packagesScanned: number;
  packages: VulnPackage[];
  counts: Record<Severity, number>;
}

export function dbCacheDir() {
  return process.env.OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY ?? path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "osv-scanner");
}

export function vulnStatus() {
  const bin = findBinary("osv-scanner");
  let dbPresent = false;
  try { dbPresent = fs.readdirSync(dbCacheDir()).length > 0; } catch {}
  return { installed: Boolean(bin), dbPresent, installHint: "go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest" };
}

export function severityOf(score: number | null, label?: string): Severity {
  if (score !== null && !Number.isNaN(score)) return score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : score > 0 ? "low" : "unknown";
  const l = (label ?? "").toLowerCase();
  return l === "critical" ? "critical" : l === "high" ? "high" : l === "moderate" || l === "medium" ? "medium" : l === "low" ? "low" : "unknown";
}

/** Loose version compare good enough for picking the smallest fix: 1.10.0 > 1.9.3. */
export function compareVersions(a: string, b: string) {
  const pa = a.split(/[.+-]/), pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0", y = pb[i] ?? "0";
    const nx = Number(x), ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) { if (nx !== ny) return nx - ny; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };

/** Turn osv-scanner JSON into per-package groups. Exported for tests. */
export function parseOsv(json: any, root: string): { packages: VulnPackage[]; scanned: number } {
  const packages: VulnPackage[] = [];
  let scanned = 0;
  for (const result of json.results ?? []) {
    const source = path.relative(root, result.source?.path ?? "").split(path.sep).join("/") || result.source?.path || "";
    for (const p of result.packages ?? []) {
      scanned++;
      const pkg = p.package ?? {};
      const byId = new Map<string, any>((p.vulnerabilities ?? []).map((v: any) => [v.id, v]));
      const groups: VulnGroup[] = (p.groups ?? [{ ids: [...byId.keys()], aliases: [], max_severity: "" }]).map((g: any) => {
        const vulns = (g.ids as string[]).map((id) => byId.get(id)).filter(Boolean);
        const first = vulns[0] ?? {};
        const score = g.max_severity ? Number(g.max_severity) : null;
        const fixes: string[] = [];
        for (const v of vulns) for (const a of v.affected ?? []) {
          if (a.package?.name && a.package.name !== pkg.name) continue;
          for (const r of a.ranges ?? []) for (const e of r.events ?? []) if (e.fixed && compareVersions(e.fixed, pkg.version ?? "0") > 0) fixes.push(e.fixed);
        }
        fixes.sort(compareVersions);
        const aliases = [...new Set([...(g.aliases ?? []), ...vulns.flatMap((v: any) => v.aliases ?? [])])].filter((a) => a !== first.id);
        // Prefer a CVE id for display when there is one.
        const display = [first.id, ...aliases].find((a) => /^CVE-/.test(a)) ?? first.id ?? g.ids[0];
        return {
          id: display, aliases: [first.id, ...aliases].filter((a) => a && a !== display),
          summary: first.summary ?? first.details?.slice(0, 160) ?? "No summary provided.",
          severity: severityOf(score, first.database_specific?.severity), score: score !== null && !Number.isNaN(score) ? score : null,
          fixedIn: fixes[0] ?? null, url: `https://osv.dev/vulnerability/${first.id ?? g.ids[0]}`,
        };
      });
      groups.sort((a, b) => RANK[b.severity] - RANK[a.severity] || (b.score ?? 0) - (a.score ?? 0));
      // The smallest version that fixes every known issue (if each one has a fix).
      const allFixes = groups.map((g) => g.fixedIn);
      const fix = allFixes.every(Boolean) ? (allFixes as string[]).sort(compareVersions).pop()! : null;
      packages.push({ name: pkg.name, version: pkg.version, ecosystem: pkg.ecosystem, source, vulns: groups, fix });
    }
  }
  packages.sort((a, b) => RANK[b.vulns[0]?.severity ?? "unknown"] - RANK[a.vulns[0]?.severity ?? "unknown"] || a.name.localeCompare(b.name));
  return { packages, scanned };
}

const NO_DB = /no offline version of the OSV database/i;

let cache: { key: string; result: VulnResult } | null = null;

export async function scanVulns(mode: VulnMode): Promise<VulnResult> {
  const repo = getRepo();
  const bin = findBinary("osv-scanner");
  if (!bin) throw new HttpError(400, `osv-scanner isn't installed. Install it: ${vulnStatus().installHint}`);
  const key = `${repo.root}@${repo.openedAt}@${mode === "download" ? "offline" : mode}`;
  if (cache?.key === key && mode !== "download") return cache.result;

  const args = ["scan", "source", "-r", repo.root, "--no-call-analysis=all", "--allow-no-lockfiles", "--format", "json"];
  for (const d of IGNORED_DIRS) if (d !== ".git") args.push("--x-exclude", d);
  if (mode === "offline") args.push("--offline", "--offline-vulnerabilities");
  if (mode === "download") args.push("--offline-vulnerabilities", "--download-offline-databases");

  let stdout = "", stderr = "";
  try {
    ({ stdout, stderr } = await run(bin, args, { maxBuffer: 256 * 1024 * 1024, timeout: 600_000 }));
  } catch (e: any) {
    // Offline mode with no downloaded database: ask the user before downloading anything.
    if (mode === "offline" && NO_DB.test(String(e.stderr ?? ""))) {
      return { mode: "offline", needsDownload: true, packagesScanned: 0, packages: [], counts: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 } };
    }
    // Exit code 1 = vulnerabilities found (normal); anything else is a real failure.
    if (e.code !== 1) {
      const msg = String(e.stderr ?? e.message).split("\n").filter(Boolean).pop() ?? "osv-scanner failed";
      throw new HttpError(502, `osv-scanner failed: ${msg.slice(0, 300)}`);
    }
    stdout = e.stdout; stderr = e.stderr ?? "";
  }

  const needsDownload = mode === "offline" && NO_DB.test(stderr);
  const { packages, scanned } = parseOsv(JSON.parse(stdout || "{}"), repo.root);
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  for (const p of packages) for (const v of p.vulns) counts[v.severity]++;
  const packagesScanned = Number(stderr.match(/found (\d+) packages/g)?.reduce((s, m) => s + Number(m.match(/\d+/)![0]), 0) ?? 0) || scanned;
  const result: VulnResult = { mode: mode === "download" ? "offline" : mode, needsDownload, packagesScanned, packages: needsDownload ? [] : packages, counts };
  if (!needsDownload) cache = { key, result };
  return result;
}
