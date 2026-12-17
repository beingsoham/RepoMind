// Issue to files: paste a GitHub issue, get the files most likely involved.
// Local keyword matching (BM25-style) plus exact evidence: file paths and stack traces named in the issue,
// and function/class names that exist in the code. No AI, nothing leaves your machine.
import { getRepo, readText, HttpError, BINARY_EXT, ext } from "../repo.ts";
import { dependencyGraph, dependentsOf } from "./graph.ts";
import { isTestFile, conventionIndex } from "./blast.ts";
import { allSymbols } from "./symbols.ts";
import { languageOf } from "./languages.ts";
import { NOISE_FILE } from "./gitlog.ts";
import { ownership } from "./ownership.ts";

const MAX_INPUT = 20_000;
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 200_000;
const MAX_TERMS = 40;
const DEADLINE_MS = 8000;

const STOP = new Set(`the and for are but not you all can had her was one our out has his how its may new now see two who did get him let put say she too use way
this that with have from they will would there their what about which when your said each make like time just know take into year some could them than then
issue bug problem please thanks thank hello expected actual steps reproduce reproduction version versions environment describe description behaviour behavior
error errors fail fails failed failing working works work does doesn't don't doesnt dont should shouldn't cannot can't cant using used uses since after before
also still only even well here where while being been were because trying tried able need needs want wants run running runs get gets got getting
below above following followed seems seem happens happen happening anyone someone something nothing everything null undefined true false`.split(/\s+/));

export interface Evidence { line: number; text: string }
export interface Match {
  path: string;
  score: number;
  reasons: string[];
  lines: Evidence[];
  tests: string[];
  dependents: number;
  owner: string | null;
  namedInIssue: boolean;
}
export interface IssueMatch {
  confidence: "high" | "medium" | "low";
  terms: string[];
  branch: string;
  results: Match[];
  filesScanned: number;
  notes: string[];
}

/** Split identifiers and prose into lowercase words: "refreshToken_expiry" gives refresh, token, expiry. */
export function words(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && w.length <= 30 && !STOP.has(w) && !/^\d+$/.test(w));
}

const slug = (s: string) => words(s).slice(0, 5).join("-");

export async function matchIssue(raw: string): Promise<IssueMatch> {
  const text = String(raw ?? "").slice(0, MAX_INPUT);
  if (text.trim().length < 12) throw new HttpError(400, "Paste the issue text first (a title and a few lines is enough).");
  const repo = getRepo();
  const started = Date.now();
  const notes: string[] = [];

  // ---- 1. Files named in the issue: paths, stack-trace lines ----
  const allPaths = repo.files.map((f) => f.path);
  const pathSet = new Set(allPaths);
  const byBase = new Map<string, string[]>();
  for (const f of allPaths) { const b = f.split("/").pop()!; byBase.set(b, [...(byBase.get(b) ?? []), f]); }
  const named = new Map<string, number | undefined>(); // path → line from the issue
  for (let tok of text.split(/[\s"'`()[\]{}<>,;|]+/)) {
    if (!tok || tok.length > 200 || !tok.includes(".")) continue;
    tok = tok.replace(/^(?:a|b)\//, "").replace(/^\.\/+/, "").replace(/[.:]+$/, "");
    const m = tok.match(/^(.*?)(?::(\d{1,6}))?(?::\d{1,6})?$/);
    const file = (m?.[1] ?? tok).replace(/^file:\/+/, "");
    const line = m?.[2] ? Number(m[2]) : undefined;
    if (!file || file.length > 200) continue;
    let hits: string[] = [];
    if (pathSet.has(file)) hits = [file];
    else if (!file.includes("/") && byBase.has(file)) hits = byBase.get(file)!.slice(0, 3);
    else if (file.includes("/")) hits = allPaths.filter((p) => p.endsWith("/" + file)).slice(0, 3);
    for (const h of hits) if (!named.has(h) || (line && !named.get(h))) named.set(h, line);
  }

  // ---- 2. Names in the issue that exist in the code ----
  const syms = await allSymbols();
  const symByName = new Map<string, typeof syms>();
  for (const s of syms) if (s.name.length >= 4) symByName.set(s.name, [...(symByName.get(s.name) ?? []), s]);
  const backticked = new Set([...text.matchAll(/`([A-Za-z_$][\w$.]{2,60})`/g)].map((m) => m[1].split(".").pop()!));
  const symbolHits = new Map<string, { name: string; line: number }[]>();
  const idents = new Set<string>();
  for (const t of text.split(/[^A-Za-z0-9_$]+/)) {
    if (t.length < 4 || t.length > 60 || !/^[A-Za-z_$]/.test(t)) continue;
    const distinctive = /[a-z][A-Z]/.test(t) || t.includes("_") || /^[A-Z][a-z]+[A-Z]/.test(t) || backticked.has(t);
    if (distinctive) idents.add(t);
  }
  for (const id of idents) {
    for (const s of (symByName.get(id) ?? []).slice(0, 4)) {
      if (isTestFile(s.file)) continue;
      symbolHits.set(s.file, [...(symbolHits.get(s.file) ?? []), { name: s.name, line: s.line }]);
    }
  }

  // ---- 3. Search terms ----
  const weightOf = new Map<string, number>();
  const bump = (w: string, n: number) => weightOf.set(w, (weightOf.get(w) ?? 0) + n);
  for (const w of words(text)) bump(w, 1);
  for (const id of idents) for (const w of words(id)) bump(w, 2);
  const terms = [...weightOf.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_TERMS).map(([w]) => w);
  const termSet = new Set(terms);
  if (!terms.length && !named.size && !symbolHits.size) throw new HttpError(400, "Couldn't find anything searchable in that text. Add the error message, a function name or a file name.");

  // ---- 4. Scan the repository once, counting only the search terms ----
  interface Doc { path: string; len: number; tf: Map<string, number> }
  const docs: Doc[] = [];
  const df = new Map<string, number>();
  let scanned = 0, timedOut = false;
  for (const f of repo.files) {
    if (scanned >= MAX_FILES) { notes.push(`Only the first ${MAX_FILES.toLocaleString("en-US")} files were searched.`); break; }
    if (Date.now() - started > DEADLINE_MS) { timedOut = true; break; }
    if (f.size > MAX_FILE_BYTES || BINARY_EXT.has(ext(f.path)) || NOISE_FILE.test(f.path) || /\.(min\.[cm]?js|map|svg|lock)$/.test(f.path)) continue;
    if (!languageOf(f.path) && !/\.(md|mdx|txt|rst)$/i.test(f.path)) continue;
    const src = await readText(f.path);
    if (!src) continue;
    scanned++;
    const tf = new Map<string, number>();
    let len = 0;
    for (const w of words(src)) { len++; if (termSet.has(w)) tf.set(w, (tf.get(w) ?? 0) + 1); }
    for (const w of words(f.path)) if (termSet.has(w)) tf.set(w, (tf.get(w) ?? 0) + 3); // a matching file name counts a lot
    if (tf.size) { for (const w of tf.keys()) df.set(w, (df.get(w) ?? 0) + 1); }
    docs.push({ path: f.path, len: Math.max(len, 1), tf });
  }
  if (timedOut) notes.push("The search stopped early on a very large repository, so some files weren't searched.");
  const avg = docs.reduce((s, d) => s + d.len, 0) / Math.max(docs.length, 1);
  const N = Math.max(docs.length, 1);

  // ---- 5. Score ----
  const scores = new Map<string, { score: number; reasons: string[]; hit: string[] }>();
  const entry = (p: string) => scores.get(p) ?? (scores.set(p, { score: 0, reasons: [], hit: [] }), scores.get(p)!);
  for (const d of docs) {
    if (!d.tf.size || isTestFile(d.path) || NOISE_FILE.test(d.path)) continue;
    let s = 0;
    const hit: string[] = [];
    for (const [w, tf] of d.tf) {
      const idf = Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));
      s += idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (d.len / avg)))) * (weightOf.get(w) ?? 1) ** 0.5;
      hit.push(w);
    }
    if (/\.(md|mdx|txt|rst)$/i.test(d.path)) s *= 0.4; // docs match a lot of words, and are rarely what to change
    const e = entry(d.path);
    e.score += s;
    e.hit = hit.sort((a, b) => (df.get(a) ?? 0) - (df.get(b) ?? 0));
  }
  const top = Math.max(1, ...[...scores.values()].map((e) => e.score));
  for (const [p, hits] of symbolHits) {
    const e = entry(p);
    e.score += top * 0.5 * Math.min(hits.length, 2);
    e.reasons.push(`defines ${[...new Set(hits.map((h) => `\`${h.name}\``))].slice(0, 3).join(", ")}, which the issue mentions`);
  }
  for (const [p, line] of named) {
    if (isTestFile(p)) continue;
    const e = entry(p);
    e.score += top * 3;
    e.reasons.unshift(line ? `named in the issue (line ${line})` : "named in the issue");
  }

  const ranked = [...scores.entries()].filter(([, e]) => e.score > 0).sort((a, b) => b[1].score - a[1].score).slice(0, 8);
  const best = ranked[0]?.[1].score ?? 0;
  const second = ranked[1]?.[1].score ?? 0;

  // ---- 6. Details for the top few: matching lines, tests, dependents, who knows it ----
  const graph = await dependencyGraph().catch(() => null);
  const testsFor = conventionIndex(allPaths);
  const owners = await ownership().then((o) => new Map(o.files.map((f) => [f.path, f.owners[0]?.author ?? null]))).catch(() => new Map<string, string | null>());
  const results: Match[] = [];
  for (const [p, e] of ranked) {
    const src = (await readText(p)) ?? "";
    const wantLine = named.get(p);
    const evidence: Evidence[] = [];
    if (wantLine) {
      const l = src.split("\n")[wantLine - 1];
      if (l !== undefined) evidence.push({ line: wantLine, text: l.trim().slice(0, 160) });
    }
    const scored: { line: number; text: string; n: number }[] = [];
    src.split("\n").forEach((l, i) => {
      if (l.length > 400) return;
      const n = new Set(words(l).filter((w) => termSet.has(w))).size;
      if (n >= (terms.length > 6 ? 2 : 1)) scored.push({ line: i + 1, text: l.trim().slice(0, 160), n });
    });
    for (const s of scored.sort((a, b) => b.n - a.n || a.line - b.line)) {
      if (evidence.length >= 3) break;
      if (!evidence.some((x) => x.line === s.line)) evidence.push({ line: s.line, text: s.text });
    }
    if (e.hit.length) e.reasons.push(`mentions ${e.hit.slice(0, 5).join(", ")}`);
    results.push({
      path: p,
      score: Math.min(100, Math.round((100 * e.score) / best)),
      reasons: e.reasons,
      lines: evidence,
      tests: testsFor(p).slice(0, 3),
      dependents: graph ? dependentsOf(graph, p).length : 0,
      owner: owners.get(p) ?? null,
      namedInIssue: named.has(p),
    });
  }

  const confidence: IssueMatch["confidence"] =
    named.size || symbolHits.size || (best > 0 && best >= second * 1.8) ? "high" : best >= second * 1.25 && best > 0 ? "medium" : "low";
  if (!results.length) notes.push("Nothing in the code matched. Try adding the exact error message or a function name.");
  else if (confidence === "low") notes.push("No file stands out. Treat these as places to start looking, not answers.");
  notes.push("This is keyword matching, not understanding. Always read the code before deciding where the bug is.");

  return { confidence, terms: terms.slice(0, 14), branch: slug(text.split("\n")[0]) || "my-change", results, filesScanned: scanned, notes };
}
