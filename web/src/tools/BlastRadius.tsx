import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { FlaskConical, GitBranch, History, Radar, RefreshCw, Search, X } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

interface Result {
  files: string[];
  notInGraph: string[];
  affected: { id: string; depth: number; isTest: boolean }[];
  tests: { id: string; reason: string }[];
  inlineTests: string[];
  risk: "low" | "medium" | "high";
  reasons: string[];
  testCommand: string | null;
  coChanged: { id: string; with: string; confidence: number; shared: number }[];
}

const RISK = {
  low: { tone: "ok" as const, label: "Low risk", color: "var(--color-c-green)" },
  medium: { tone: "warn" as const, label: "Medium risk", color: "var(--color-c-amber)" },
  high: { tone: "fail" as const, label: "High risk", color: "var(--color-c-rose)" },
};

function ResultView({ r }: { r: Result }) {
  const risk = RISK[r.risk];
  const byDepth = useMemo(() => {
    const m = new Map<number, Result["affected"]>();
    for (const a of r.affected) m.set(a.depth, [...(m.get(a.depth) ?? []), a]);
    return [...m.entries()];
  }, [r]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border p-5" style={{ borderColor: `color-mix(in oklab, ${risk.color} 45%, transparent)`, background: `color-mix(in oklab, ${risk.color} 8%, var(--color-panel))` }}>
        <div className="flex flex-wrap items-center gap-3">
          <Radar size={22} style={{ color: risk.color }} />
          <span className="text-2xl font-extrabold tracking-tight" style={{ color: risk.color }}>{risk.label}</span>
          <span className="text-sm text-dim">{r.affected.length} file{r.affected.length === 1 ? "" : "s"} affected · {r.tests.length + r.inlineTests.length} test file{r.tests.length + r.inlineTests.length === 1 ? "" : "s"}</span>
        </div>
        <ul className="mt-3 space-y-1 text-sm">
          {r.reasons.map((reason) => <li key={reason} className="flex gap-2"><span className="text-faint">•</span>{reason}</li>)}
        </ul>
        {r.notInGraph.length > 0 && (
          <p className="mt-3 text-xs text-faint">Not analysed (not source files the graph understands): {r.notInGraph.join(", ")}</p>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Panel title={`Affected files (${r.affected.length})`} right={<span className="text-xs text-faint">grouped by distance</span>}>
          {r.affected.length === 0 ? (
            <p className="p-4 text-sm text-dim">Nothing else imports {r.files.length > 1 ? "these files" : "this file"}.</p>
          ) : (
            <div className="max-h-[28rem] overflow-y-auto">
              {byDepth.map(([depth, list]) => (
                <div key={depth}>
                  <div className="sticky top-0 border-b border-line bg-panel px-4 py-1.5 text-xs font-medium text-dim">
                    {depth === 1 ? "Directly imports it" : `${depth} hops away`} · {list.length}
                  </div>
                  <ul className="py-1">
                    {list.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-1 hover:bg-raised">
                        <Link to={`/tools/dependency-graph?file=${encodeURIComponent(a.id)}`} className="truncate font-mono text-xs hover:text-accent">{a.id}</Link>
                        {a.isTest && <Badge tone="ok">test</Badge>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={<span className="flex items-center gap-1.5"><FlaskConical size={14} /> Tests to run</span>}>
          {r.tests.length === 0 && r.inlineTests.length === 0 ? (
            <p className="p-4 text-sm text-dim">No tests cover this. Consider adding one before you change it.</p>
          ) : (
            <ul className="divide-y divide-line">
              {r.tests.map((t) => (
                <li key={t.id} className="px-4 py-2">
                  <Link to={fileLink(t.id)} className="block truncate font-mono text-xs hover:text-accent">{t.id}</Link>
                  <span className="text-xs text-faint">{t.reason}</span>
                </li>
              ))}
              {r.inlineTests.map((f) => (
                <li key={f} className="px-4 py-2">
                  <Link to={fileLink(f)} className="block truncate font-mono text-xs hover:text-accent">{f}</Link>
                  <span className="text-xs text-faint">has tests inside the file (#[cfg(test)])</span>
                </li>
              ))}
            </ul>
          )}
          {r.testCommand && (
            <div className="border-t border-line p-3">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-2">
                <code className="truncate font-mono text-xs"><span className="select-none text-faint">$ </span>{r.testCommand}</code>
                <CopyButton text={r.testCommand} />
              </div>
            </div>
          )}
        </Panel>
      </div>

      {r.coChanged.length > 0 && (
        <Panel
          title={<span className="flex items-center gap-1.5"><History size={14} /> Usually changed together (from git history)</span>}
          right={<span className="text-xs text-faint">not reached through imports, easy to forget</span>}
        >
          <ul className="divide-y divide-line">
            {r.coChanged.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-2 hover:bg-raised">
                <Link to={fileLink(c.id)} className="min-w-0 flex-1 truncate font-mono text-xs hover:text-accent">{c.id}</Link>
                <span className="shrink-0 text-xs text-dim">
                  changed in <b className="text-ink">{c.confidence}%</b> of commits to <span className="font-mono">{c.with.split("/").pop()}</span> · {c.shared}×
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function ChangesMode() {
  const { data, error, loading, reload } = useApi<{ files: string[]; result: Result | null }>("/tools/blast/changes");
  if (loading) return <Loading label="Reading git status and tracing dependents…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">{data.files.length} changed file{data.files.length === 1 ? "" : "s"} (uncommitted)</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {data.files.slice(0, 30).map((f) => <span key={f} className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px]">{f}</span>)}
          </div>
        </div>
        <button onClick={reload} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink">
          <RefreshCw size={14} /> Re-check
        </button>
      </div>
      {data.result ? <ResultView r={data.result} /> : (
        <p className="rounded-xl border border-line bg-panel p-6 text-center text-sm text-dim">
          No uncommitted changes. Edit some files, then press Re-check. Or switch to <b className="text-ink">Pick files</b>.
        </p>
      )}
    </div>
  );
}

function PickMode() {
  const [params, setParams] = useSearchParams();
  const selected = params.getAll("file");
  const graph = useApi<{ nodes: { id: string; importedBy: number }[] }>("/tools/graph");
  const [q, setQ] = useState("");
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? (graph.data?.nodes ?? []).filter((n) => n.id.toLowerCase().includes(needle) && !selected.includes(n.id)).slice(0, 10) : [];
  }, [q, graph.data, selected]);

  const setFiles = (files: string[]) => {
    const next = new URLSearchParams();
    next.set("mode", "pick");
    files.forEach((f) => next.append("file", f));
    setParams(next);
  };
  const path = selected.length ? `/tools/blast?${selected.map((f) => `path=${encodeURIComponent(f)}`).join("&")}` : null;
  const result = useApi<Result>(path);

  return (
    <div className="space-y-5">
      <div className="relative">
        <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 focus-within:border-accent">
          <Search size={15} className="text-dim" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a file you plan to change…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
        </label>
        {matches.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
            {matches.map((n) => (
              <li key={n.id}>
                <button onClick={() => { setFiles([...selected, n.id]); setQ(""); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left font-mono text-xs hover:bg-raised">
                  {n.id} <span className="text-faint">← {n.importedBy}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((f) => (
            <span key={f} className="inline-flex items-center gap-1 rounded-md border border-line bg-raised py-0.5 pl-2 pr-1 font-mono text-xs">
              {f}
              <button onClick={() => setFiles(selected.filter((s) => s !== f))} className="rounded p-0.5 text-faint hover:text-ink" aria-label={`Remove ${f}`}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      {!selected.length ? <p className="text-sm text-dim">Add one or more files to see what changing them could break.</p>
        : result.loading ? <Loading label="Tracing dependents…" />
        : result.error ? <ErrorBox message={result.error} />
        : result.data && <ResultView r={result.data} />}
    </div>
  );
}

export function BlastRadius() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "pick" || params.has("file") ? "pick" : "changes";
  const tab = (id: "changes" | "pick", label: string, Icon: typeof GitBranch) => (
    <button
      onClick={() => setParams(id === "pick" ? { mode: "pick" } : {})}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${mode === id ? "bg-ink text-bg" : "text-dim hover:bg-raised hover:text-ink"}`}
    >
      <Icon size={14} /> {label}
    </button>
  );
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Blast radius</h1>
        <p className="mt-1 text-dim">What could break if you change these files, and which tests to run.</p>
      </div>
      <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1">
        {tab("changes", "My uncommitted changes", GitBranch)}
        {tab("pick", "Pick files", Search)}
      </div>
      {mode === "changes" ? <ChangesMode /> : <PickMode />}
    </div>
  );
}
