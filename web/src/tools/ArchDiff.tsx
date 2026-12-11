import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowRight, GitCompareArrows, Minus, Plus, RefreshCw } from "lucide-react";
import { useApi } from "../lib/api";
import { ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

const WORKTREE = "WORKTREE";

interface Refs { current: string; branches: string[]; tags: string[]; commits: { sha: string; subject: string; when: string }[] }
interface Diff {
  base: string; head: string;
  files: { added: string[]; removed: string[] };
  edges: { added: { from: string; to: string }[]; removed: { from: string; to: string }[] };
  cycles: { added: string[][]; resolved: string[][] };
  packages: { added: { name: string; uses: number }[]; removed: string[] };
  stack: { added: string[]; removed: string[] };
  env: { added: string[]; removed: string[] };
  routes: { added: string[]; removed: string[] };
  hubs: { id: string; before: number; after: number }[];
  summary: Record<string, number>;
}

function RefPicker({ label, value, onChange, refs, allowWorktree }: { label: string; value: string; onChange: (v: string) => void; refs: Refs; allowWorktree?: boolean }) {
  const [custom, setCustom] = useState("");
  const known = new Set([WORKTREE, "HEAD", ...refs.branches, ...refs.tags, ...refs.commits.map((c) => c.sha)]);
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 text-xs font-medium text-dim">{label}</div>
      <select value={known.has(value) ? value : "__custom"} onChange={(e) => e.target.value !== "__custom" && onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-line bg-panel px-2 font-mono text-xs outline-none focus:border-accent">
        {allowWorktree && <option value={WORKTREE}>Working tree (your current files)</option>}
        <option value="HEAD">HEAD (last commit on {refs.current})</option>
        {refs.branches.length > 0 && <optgroup label="Branches">{refs.branches.map((b) => <option key={b} value={b}>{b}</option>)}</optgroup>}
        {refs.tags.length > 0 && <optgroup label="Tags">{refs.tags.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>}
        <optgroup label="Recent commits">{refs.commits.map((c) => <option key={c.sha} value={c.sha}>{c.sha} · {c.subject.slice(0, 50)} · {c.when}</option>)}</optgroup>
        {!known.has(value) && <option value="__custom">{value}</option>}
      </select>
      <form className="mt-1.5 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { onChange(custom.trim()); setCustom(""); } }}>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="or type a ref: HEAD~20, v1.2.0, a1b2c3d" className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2 font-mono text-[11px] outline-none focus:border-accent" />
        <button className="rounded-md border border-line px-2 text-xs text-dim hover:text-ink">Use</button>
      </form>
    </div>
  );
}

function Delta({ added, removed, render, empty }: { added: ReactNode[]; removed: ReactNode[]; render?: "chips" | "list"; empty: string }) {
  if (!added.length && !removed.length) return <p className="p-4 text-sm text-faint">{empty}</p>;
  const item = (n: ReactNode, i: number, tone: "add" | "del") => (
    <li key={i} className={`flex items-center gap-1.5 ${render === "chips" ? `rounded-md border px-1.5 py-0.5 ${tone === "add" ? "border-c-green/40 bg-c-green/10 text-c-green" : "border-c-rose/40 bg-c-rose/10 text-c-rose"}` : "px-4 py-1"}`}>
      {tone === "add" ? <Plus size={11} className={render === "chips" ? "" : "text-c-green"} /> : <Minus size={11} className={render === "chips" ? "" : "text-c-rose"} />}
      <span className="min-w-0 truncate font-mono text-xs">{n}</span>
    </li>
  );
  return (
    <ul className={render === "chips" ? "flex flex-wrap gap-1.5 p-4" : "max-h-72 overflow-y-auto py-1"}>
      {added.map((n, i) => item(n, i, "add"))}
      {removed.map((n, i) => item(n, i + added.length, "del"))}
    </ul>
  );
}

function Result({ base, head }: { base: string; head: string }) {
  const { data, error, loading, reload } = useApi<Diff>(`/tools/archdiff?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}`);
  if (loading) return <Loading label="Extracting the old version and comparing… (first run on a big repo can take a few seconds)" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  const s = data.summary;
  const chips: [string, number, "good" | "bad" | "neutral"][] = [
    ["files added", s.filesAdded, "neutral"], ["files removed", s.filesRemoved, "neutral"],
    ["imports added", s.edgesAdded, "neutral"], ["imports removed", s.edgesRemoved, "neutral"],
    ["new cycles", s.newCycles, s.newCycles ? "bad" : "neutral"], ["cycles resolved", s.resolvedCycles, s.resolvedCycles ? "good" : "neutral"],
    ["new packages", s.newPackages, "neutral"], ["packages dropped", s.removedPackages, "neutral"],
    ["routes added", s.routesAdded, "neutral"], ["routes removed", s.routesRemoved, s.routesRemoved ? "bad" : "neutral"],
  ];
  const fileItem = (p: string) => <Link to={fileLink(p)} className="hover:text-accent">{p}</Link>;
  const edgeItem = (e: { from: string; to: string }) => <span title={`${e.from} → ${e.to}`}>{e.from} <span className="text-faint">→</span> {e.to}</span>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel px-4 py-3 text-sm">
        <span className="truncate font-mono text-xs text-dim">{data.base}</span>
        <ArrowRight size={14} className="shrink-0 text-faint" />
        <span className="truncate font-mono text-xs">{data.head}</span>
        <button onClick={reload} className="ml-auto inline-flex items-center gap-1 text-xs text-dim hover:text-ink"><RefreshCw size={12} /> Refresh</button>
      </div>

      <div className="flex flex-wrap gap-2">
        {chips.map(([label, n, tone]) => (
          <span key={label} className={`rounded-lg border px-2.5 py-1 text-sm ${n === 0 ? "border-line text-faint" : tone === "bad" ? "border-c-rose/40 bg-c-rose/10 text-c-rose" : tone === "good" ? "border-c-green/40 bg-c-green/10 text-c-green" : "border-line bg-panel"}`}>
            <b>{n}</b> {label}
          </span>
        ))}
      </div>

      {(data.cycles.added.length > 0 || data.cycles.resolved.length > 0) && (
        <Panel title="Import cycles">
          <ul className="divide-y divide-line">
            {data.cycles.added.map((c, i) => (
              <li key={`a${i}`} className="px-4 py-2"><span className="mr-2 text-xs font-semibold text-c-rose">NEW</span><span className="font-mono text-xs">{c.join(" ⇄ ")}</span></li>
            ))}
            {data.cycles.resolved.map((c, i) => (
              <li key={`r${i}`} className="px-4 py-2"><span className="mr-2 text-xs font-semibold text-c-green">RESOLVED</span><span className="font-mono text-xs text-dim">{c.join(" ⇄ ")}</span></li>
            ))}
          </ul>
        </Panel>
      )}

      {(data.routes.added.length > 0 || data.routes.removed.length > 0) && (
        <Panel title="API routes" right={<span className="text-xs text-faint">removed routes can break clients</span>}>
          <Delta render="chips" added={data.routes.added} removed={data.routes.removed} empty="" />
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="External packages"><Delta render="chips" added={data.packages.added.map((p) => `${p.name} (${p.uses})`)} removed={data.packages.removed} empty="No package changes." /></Panel>
        <Panel title="Tech stack"><Delta render="chips" added={data.stack.added} removed={data.stack.removed} empty="Same stack." /></Panel>
        <Panel title="Environment variables"><Delta render="chips" added={data.env.added} removed={data.env.removed} empty="No new configuration needed." /></Panel>
      </div>

      {data.hubs.length > 0 && (
        <Panel title="Files whose importers changed most" right={<span className="text-xs text-faint">more importers = more fragile</span>}>
          <ul className="divide-y divide-line">
            {data.hubs.map((h) => (
              <li key={h.id} className="flex items-center gap-3 px-4 py-1.5">
                <Link to={`/tools/dependency-graph?file=${encodeURIComponent(h.id)}`} className="min-w-0 flex-1 truncate font-mono text-xs hover:text-accent">{h.id}</Link>
                <span className="font-mono text-xs text-dim">{h.before} → <b className="text-ink">{h.after}</b></span>
                <span className={`w-10 text-right font-mono text-xs ${h.after > h.before ? "text-c-amber" : "text-c-green"}`}>{h.after > h.before ? "+" : ""}{h.after - h.before}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title={`Source files (${s.filesAdded} added, ${s.filesRemoved} removed)`}>
          <Delta added={data.files.added.map(fileItem)} removed={data.files.removed.map((p) => p)} empty="No source files added or removed." />
        </Panel>
        <Panel title={`Internal imports (${s.edgesAdded} added, ${s.edgesRemoved} removed)`}>
          <Delta added={data.edges.added.map(edgeItem)} removed={data.edges.removed.map(edgeItem)} empty="No import changes." />
        </Panel>
      </div>
    </div>
  );
}

export function ArchDiff() {
  const [params, setParams] = useSearchParams();
  const refs = useApi<Refs>("/tools/archdiff/refs");
  const base = params.get("base");
  const head = params.get("head");
  const [draftBase, setDraftBase] = useState(base ?? "HEAD");
  const [draftHead, setDraftHead] = useState(head ?? WORKTREE);
  const compare = (b: string, h: string) => { setDraftBase(b); setDraftHead(h); setParams({ base: b, head: h }); };

  const presets: [string, string, string][] = [
    ["Uncommitted changes", "HEAD", WORKTREE],
    ["Last commit", "HEAD~1", "HEAD"],
    ["Last 10 commits", "HEAD~10", "HEAD"],
    ...(refs.data?.tags[0] ? [[`Since ${refs.data.tags[0]}`, refs.data.tags[0], "HEAD"] as [string, string, string]] : []),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Architecture diff</h1>
        <p className="mt-1 text-dim">What changed structurally between two versions: imports, cycles, packages, stack and config. Old versions are read without checking anything out.</p>
      </div>

      {refs.loading ? <Loading label="Reading branches and commits…" /> : refs.error ? <ErrorBox message={refs.error} /> : refs.data && (
        <Panel>
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap gap-1.5">
              {presets.map(([label, b, h]) => (
                <button key={label} onClick={() => compare(b, h)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${base === b && head === h ? "border-ink bg-ink text-bg" : "border-line text-dim hover:bg-raised hover:text-ink"}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-start gap-3">
              <RefPicker label="From (older)" value={draftBase} onChange={setDraftBase} refs={refs.data} />
              <ArrowRight size={16} className="mt-8 shrink-0 text-faint" />
              <RefPicker label="To (newer)" value={draftHead} onChange={setDraftHead} refs={refs.data} allowWorktree />
              <button onClick={() => compare(draftBase, draftHead)} className="mt-[22px] inline-flex h-10 items-center gap-1.5 rounded-lg bg-ink px-4 text-sm font-semibold text-bg">
                <GitCompareArrows size={15} /> Compare
              </button>
            </div>
          </div>
        </Panel>
      )}

      {base && head ? <Result key={`${base}..${head}`} base={base} head={head} /> : (
        <p className="rounded-xl border border-line bg-panel p-6 text-center text-sm text-dim">Pick a preset or two versions, then press Compare.</p>
      )}
    </div>
  );
}
