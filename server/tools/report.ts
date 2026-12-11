// HTML Report: the whole analysis in one self-contained, offline HTML file anyone can open.
// No scripts at all (a CSP meta tag forbids them), no external requests, and every piece of text
// that comes from the repository is HTML-escaped, so sharing a report is safe.
import { getRepo } from "../repo.ts";
import { languages } from "./languages.ts";
import { stack } from "./stack.ts";
import { setupDoctor } from "./setup.ts";
import { envMap } from "./env.ts";
import { dependencyGraph } from "./graph.ts";
import { apiRoutes } from "./routes.ts";
import { hotspots } from "./hotspots.ts";
import { ownership } from "./ownership.ts";
import { deadCode } from "./deadcode.ts";
import { scanSecrets } from "./secrets.ts";
import { dataModel } from "./datamodel.ts";
import { architectureDiagram } from "./archdiagram.ts";
import { codebaseTour } from "./tour.ts";
import { goodFirstFiles } from "./firstfiles.ts";
import { docsDrift } from "./docsdrift.ts";
import { isTestFile } from "./blast.ts";

export const REPORT_SECTIONS = ["overview", "run", "architecture", "api", "data", "hotspots", "ownership", "quality", "security", "start"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (n: number) => n.toLocaleString("en-US");
const table = (head: string[], rows: (string | number)[][], raw = false) =>
  rows.length ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${raw ? c : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<p class="muted">None.</p>`;
const code = (s: string) => `<code>${esc(s)}</code>`;
const section = (id: string, title: string, body: string) => `<section id="${id}"><h2>${esc(title)}</h2>${body}</section>`;
const safe = async <T>(p: Promise<T>) => p.catch(() => null);

function archSvg(d: Awaited<ReturnType<typeof architectureDiagram>>) {
  const W = 176, H = 48, COL = 236, ROW = 68, PAD = 16;
  const pos = new Map(d.nodes.map((n) => [n.id, { x: PAD + n.layer * COL, y: PAD + n.order * ROW }]));
  const width = PAD * 2 + Math.max(0, ...d.nodes.map((n) => n.layer)) * COL + W;
  const height = PAD * 2 + Math.max(0, ...d.nodes.map((n) => n.order)) * ROW + H + 28;
  const maxN = Math.max(1, ...d.edges.map((e) => e.n));
  const edges = d.edges.map((e) => {
    const a = pos.get(e.from)!, b = pos.get(e.to)!;
    const path = b.x > a.x
      ? `M${a.x + W},${a.y + H / 2} C${(a.x + W + b.x) / 2},${a.y + H / 2} ${(a.x + W + b.x) / 2},${b.y + H / 2} ${b.x},${b.y + H / 2}`
      : `M${a.x + W / 2},${a.y + H} C${a.x + W / 2},${Math.max(a.y, b.y) + H + 30} ${b.x + W / 2},${Math.max(a.y, b.y) + H + 30} ${b.x + W / 2},${b.y + H}`;
    return `<path d="${path}" class="${e.back ? "edge back" : "edge"}" stroke-width="${(1 + 3 * e.n / maxN).toFixed(1)}" marker-end="url(#a)"><title>${esc(`${e.from} → ${e.to}: ${e.n}`)}</title></path>`;
  }).join("");
  const nodes = d.nodes.map((n) => {
    const p = pos.get(n.id)!;
    const label = n.id.length > 22 ? "…" + n.id.slice(-21) : n.id;
    return `<g transform="translate(${p.x},${p.y})"><rect width="${W}" height="${H}" rx="9" class="node"/><text x="10" y="20" class="nt">${esc(label)}</text><text x="10" y="37" class="ns">${n.files} ${n.files === 1 ? "file" : "files"}${n.convention ? ` · ${esc(n.convention)}` : ""}</text></g>`;
  }).join("");
  return `<div class="scroll"><svg width="${width}" height="${height}" role="img" aria-label="Folder dependency diagram"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ah"/></marker></defs>${edges}${nodes}</svg></div>`;
}

const CSS = `
:root{--bg:#111215;--panel:#17181c;--raised:#1e2025;--line:#2a2c32;--ink:#ecebe6;--dim:#9a9993;--faint:#66655f;--accent:#67e8b0;--amber:#f3c86b;--rose:#ff9db0;--blue:#93a8ff;color-scheme:dark}
@media (prefers-color-scheme:light){:root{--bg:#f6f5f1;--panel:#fff;--raised:#efeee9;--line:#e0ded7;--ink:#1b1b19;--dim:#5d5c57;--faint:#8f8d86;--accent:#1f9d6a;--amber:#b7791f;--rose:#c53048;--blue:#3d5bd9;color-scheme:light}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 system-ui,-apple-system,"Segoe UI",Inter,sans-serif}
main{max-width:1040px;margin:0 auto;padding:40px 24px 80px}h1{font-size:34px;margin:0;letter-spacing:-.02em}h2{font-size:20px;margin:0 0 12px;letter-spacing:-.01em}h3{font-size:14px;margin:18px 0 6px}
header p{color:var(--dim);margin:6px 0 0}.muted{color:var(--dim)}.small{font-size:12px;color:var(--faint)}
section{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px 22px;margin-top:18px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin-top:18px}nav a{color:var(--dim);text-decoration:none;border:1px solid var(--line);border-radius:8px;padding:3px 9px;font-size:12px}nav a:hover{color:var(--ink)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.stat{background:var(--raised);border-radius:10px;padding:10px 12px}.stat b{display:block;font-size:22px}.stat span{color:var(--dim);font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:4px}th{text-align:left;color:var(--faint);font-weight:500;font-size:12px;border-bottom:1px solid var(--line);padding:6px 8px}td{border-bottom:1px solid var(--line);padding:6px 8px;vertical-align:top}tr:last-child td{border-bottom:0}
code,pre{font-family:ui-monospace,"SF Mono","JetBrains Mono",Menlo,monospace;font-size:12px}code{background:var(--raised);border-radius:5px;padding:1px 5px}pre{background:var(--raised);border-radius:10px;padding:12px;overflow:auto}
.bar{display:flex;height:10px;border-radius:6px;overflow:hidden;background:var(--raised);margin:10px 0}.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{background:var(--raised);border:1px solid var(--line);border-radius:7px;padding:2px 8px;font-size:12px}
.warn{color:var(--amber)}.bad{color:var(--rose)}.ok{color:var(--accent)}
.scroll{overflow:auto}.edge{fill:none;stroke:var(--faint)}.edge.back{stroke:var(--amber);stroke-dasharray:5 4}.ah{fill:var(--faint)}.node{fill:var(--raised);stroke:var(--line)}.nt{fill:var(--ink);font:600 12px ui-monospace,monospace}.ns{fill:var(--dim);font-size:11px}
details summary{cursor:pointer;color:var(--dim);margin-top:8px}footer{margin-top:28px;text-align:center;color:var(--faint);font-size:12px}
@media print{section{break-inside:avoid}body{background:#fff}}`;

const PALETTE = ["#93a8ff", "#8fd98f", "#f3c86b", "#c4a6ff", "#ff9db0", "#7fd9e8", "#ffad7a", "#c9e66b"];

export async function buildReport(sections: ReportSection[] = [...REPORT_SECTIONS]) {
  const repo = getRepo();
  const want = new Set(sections);
  const parts: string[] = [];
  const toc: [string, string][] = [];
  const add = (id: string, title: string, body: string) => { toc.push([id, title]); parts.push(section(id, title, body)); };

  const [lang, st, graph] = [await languages(), await stack(), await dependencyGraph()];
  const code_ = lang.languages.filter((l) => l.kind === "code");
  const codeLines = code_.reduce((s, l) => s + l.lines, 0);

  if (want.has("overview")) {
    const bar = code_.slice(0, 8).map((l, i) => `<div style="width:${(l.lines / Math.max(1, codeLines) * 100).toFixed(2)}%;background:${PALETTE[i]}" title="${esc(l.language)}"></div>`).join("");
    const byCat = new Map<string, string[]>();
    for (const t of st.technologies) byCat.set(t.category, [...(byCat.get(t.category) ?? []), t.name]);
    add("overview", "Overview", `
      <div class="stats">
        <div class="stat"><b>${fmt(repo.files.length)}</b><span>files</span></div>
        <div class="stat"><b>${fmt(codeLines)}</b><span>lines of code</span></div>
        <div class="stat"><b>${code_.length}</b><span>languages</span></div>
        <div class="stat"><b>${graph.stats.edges}</b><span>internal imports</span></div>
      </div>
      <div class="bar">${bar}</div>
      ${table(["Language", "Files", "Lines"], code_.slice(0, 10).map((l) => [l.language, fmt(l.files), fmt(l.lines)]))}
      <h3>Tech stack</h3>${table(["Category", "Technologies"], [...byCat.entries()].map(([c, n]) => [c, n.join(", ")]))}`);
  }

  if (want.has("run")) {
    const setup = await setupDoctor();
    const env = await envMap();
    const vars = env.variables.filter((v) => !v.provided && v.uses.some((u) => !isTestFile(u.file)));
    add("run", "How to run it", `
      ${setup.steps.length ? `<ol>${setup.steps.map((s) => `<li><b>${esc(s.title)}</b><pre>${esc(s.commands.join("\n"))}</pre>${s.note ? `<div class="small">${esc(s.note)}</div>` : ""}</li>`).join("")}</ol>` : `<p class="muted">No run steps could be derived from the manifests.</p>`}
      <h3>Environment variables (${vars.length})</h3><p class="small">Names only. Values are never read.</p>
      ${table(["Variable", "First read in"], vars.slice(0, 60).map((v) => [code(v.name), code(`${v.uses[0].file}:${v.uses[0].line}`)]), true)}`);
  }

  if (want.has("architecture")) {
    const d = await architectureDiagram();
    const hubs = graph.nodes.filter((n) => n.importedBy >= 2 && !isTestFile(n.id)).slice(0, 10);
    add("architecture", "Architecture", `
      <p class="muted">Folders as boxes, imports as arrows. Code on the left depends on code to its right. Dashed amber arrows close a cycle.</p>
      ${d.nodes.length ? archSvg(d) : `<p class="muted">No source folders found.</p>`}
      <h3>Most depended-on files</h3>${table(["File", "Imported by"], hubs.map((n) => [code(n.id), n.importedBy]), true)}
      <h3>Import cycles (${graph.cycles.length})</h3>${graph.cycles.length ? `<ul>${graph.cycles.slice(0, 10).map((c) => `<li>${c.map(code).join(" ⇄ ")}</li>`).join("")}</ul>` : `<p class="ok">None.</p>`}`);
  }

  if (want.has("api")) {
    const r = await safe(apiRoutes());
    if (r?.routes.length) add("api", `API routes (${r.routes.length})`, table(["Method", "Path", "Handler", "Source"], r.routes.slice(0, 300).map((x) => [x.method, code(x.path), x.handler ? code(x.handler) : "", code(`${x.file}:${x.line}`)]), true));
  }

  if (want.has("data")) {
    const dm = await safe(dataModel());
    if (dm?.entities.length) add("data", `Data model (${dm.entities.length})`, `
      ${table(["Entity", "Fields", "Source"], dm.entities.map((e) => [code(e.name), esc(e.fields.slice(0, 12).map((f) => `${f.name}${f.pk ? " (PK)" : f.ref ? ` → ${f.ref}` : ""}`).join(", ")), code(`${e.file}:${e.line}`)]), true)}
      <details><summary>ER diagram (Mermaid)</summary><pre>${esc(dm.mermaid)}</pre></details>`);
  }

  if (want.has("hotspots") && repo.isGit) {
    const h = await safe(hotspots("1y"));
    if (h?.files.length) add("hotspots", "Hotspots (last year)", `
      <p class="muted">${fmt(h.commits)} commits by ${h.authors} people. Files that change often and are big are where bugs and effort concentrate.</p>
      ${table(["File", "Score", "Commits", "Lines"], h.files.filter((f) => f.kind === "code").slice(0, 15).map((f) => [code(f.path), f.score, f.commits, fmt(f.lines)]), true)}`);
  }

  if (want.has("ownership") && repo.isGit) {
    const o = await safe(ownership());
    if (o) add("ownership", "Ownership", `
      <h3>Knowledge risks (${o.risks.length})</h3>${o.risks.length ? table(["Area", "Files", "Risk"], o.risks.slice(0, 15).map((r) => [code(r.dir), r.files, esc(r.detail)]), true) : `<p class="ok">No area depends on a single person.</p>`}
      <h3>People</h3>${table(["Name", "Share of knowledge", "Files owned", "Commits"], o.authors.slice(0, 12).map((a) => [a.name, `${a.share}%`, a.filesOwned, a.commits]))}`);
  }

  if (want.has("quality")) {
    const [dead, drift] = [await safe(deadCode()), await safe(docsDrift())];
    add("quality", "Code health", `
      <div class="stats">
        <div class="stat"><b>${dead?.unusedFiles.length ?? "–"}</b><span>unused files</span></div>
        <div class="stat"><b>${dead?.unusedExports.filter((e) => e.kind === "value").length ?? "–"}</b><span>unused exports</span></div>
        <div class="stat"><b>${dead?.unusedDeps.length ?? "–"}</b><span>unused packages</span></div>
        <div class="stat"><b>${drift?.drift.length ?? "–"}</b><span>out-of-date doc mentions</span></div>
      </div>
      ${dead?.unusedFiles.length ? `<h3>Unused files</h3>${table(["File", "Lines"], dead.unusedFiles.slice(0, 20).map((f) => [code(f.path), fmt(f.lines)]), true)}` : ""}
      ${dead?.unusedDeps.length ? `<h3>Unused packages</h3><div class="chips">${dead.unusedDeps.map((d) => `<span class="chip">${esc(d.name)}</span>`).join("")}</div>` : ""}
      ${drift?.drift.length ? `<h3>Docs drift</h3>${table(["Doc", "Mentions", "Problem"], drift.drift.slice(0, 20).map((d) => [code(`${d.doc}:${d.line}`), code(d.mention), esc(d.detail)]), true)}` : ""}`);
  }

  if (want.has("security")) {
    const s = await safe(scanSecrets("files"));
    if (s) {
      const high = s.findings.filter((f) => f.confidence === "high");
      add("security", "Security", `
        <p class="muted">Secret values are never included in this report. Engine: ${esc(s.engine)}.</p>
        <div class="stats">
          <div class="stat"><b class="${high.length ? "bad" : "ok"}">${high.length}</b><span>likely secrets</span></div>
          <div class="stat"><b>${s.findings.length - high.length}</b><span>possible secrets</span></div>
          <div class="stat"><b class="${s.committedEnvFiles.length ? "bad" : "ok"}">${s.committedEnvFiles.length}</b><span>committed .env files</span></div>
        </div>
        ${high.length ? table(["Rule", "Location"], high.slice(0, 20).map((f) => [esc(f.rule), code(`${f.file}:${f.line}`)]), true) : ""}`);
    }
  }

  if (want.has("start")) {
    const [tour, first] = [await safe(codebaseTour()), await safe(goodFirstFiles())];
    add("start", "Getting started", `
      ${tour?.steps.length ? `<h3>Reading order</h3><ol>${tour.steps.map((s) => `<li><b>${esc(s.title)}</b>: ${code(`${s.file}:${s.line}`)}<div class="small">${esc(s.description)}</div></li>`).join("")}</ol>` : ""}
      ${first?.files.length ? `<h3>Good first files</h3>${table(["File", "Score", "Why"], first.files.slice(0, 10).map((f) => [code(f.path), f.score, esc(f.reasons.join(" · "))]), true)}` : ""}`);
  }

  const date = new Date().toISOString().slice(0, 10);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="generator" content="RepoMind">
<title>${esc(repo.name)}: RepoMind report</title>
<style>${CSS}</style></head>
<body><main>
<header><h1>${esc(repo.name)}</h1><p>Repository report generated by RepoMind on ${date}. Everything here comes from static analysis of the code, manifests and git history.</p>
<nav>${toc.map(([id, t]) => `<a href="#${id}">${esc(t)}</a>`).join("")}</nav></header>
${parts.join("\n")}
<footer>Made with RepoMind · every repo tool in one place · nothing in this file runs code or loads anything from the internet</footer>
</main></body></html>`;
  return { html, bytes: Buffer.byteLength(html), sections: toc.map(([id]) => id) };
}
