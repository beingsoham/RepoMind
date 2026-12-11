import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { EyeOff, Link2, Search, TriangleAlert } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { Badge, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

type Window = "90d" | "1y" | "all";
interface Pair { a: string; b: string; shared: number; aCommits: number; bCommits: number; degree: number; confAB: number; confBA: number; linked: boolean }
interface Data { window: Window; shallow: boolean; commitsUsed: number; bulkSkipped: number; minShared: number; totalPairs: number; hiddenPairs: number; pairs: Pair[] }
interface Partners { file: string; minShared: number; partners: { id: string; shared: number; confidence: number; degree: number; linked: boolean }[] }

const short = (p: string) => p.split("/").slice(-2).join("/");

function PartnerView({ file, range, onSelect }: { file: string; range: Window; onSelect: (f: string) => void }) {
  const { data, error, loading } = useApi<Partners>(`/tools/cochange/file?path=${encodeURIComponent(file)}&window=${range}`);
  if (loading) return <Loading label="Reading history…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={fileLink(file)} className="font-mono text-sm font-semibold hover:text-accent">{file}</Link>
        <Link to={`/tools/blast-radius?file=${encodeURIComponent(file)}`} className="ml-auto text-xs text-accent hover:underline">Blast radius →</Link>
      </div>
      {data.partners.length === 0 ? (
        <p className="text-sm text-dim">No file changed together with this one at least {data.minShared} times.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {data.partners.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2">
              <button onClick={() => onSelect(p.id)} className="min-w-0 flex-1 truncate text-left font-mono text-xs hover:text-accent">{p.id}</button>
              {!p.linked && <Badge tone="warn">hidden</Badge>}
              <span className="w-40 shrink-0 text-right text-xs text-dim">
                in <b className="text-ink">{p.confidence}%</b> of its commits · {p.shared}×
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CoChange() {
  const [params, setParams] = useSearchParams();
  const range = (["90d", "1y", "all"].includes(params.get("window") ?? "") ? params.get("window") : "1y") as Window;
  const selected = params.get("file");
  const hiddenOnly = params.get("hidden") === "1";
  const [q, setQ] = useState("");
  const { data, error, loading } = useApi<Data>(`/tools/cochange?window=${range}`);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v === null ? next.delete(k) : next.set(k, v);
    setParams(next);
  };

  const files = useMemo(() => [...new Set((data?.pairs ?? []).flatMap((p) => [p.a, p.b]))].sort(), [data]);
  const matches = q.trim() ? files.filter((f) => f.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 10) : [];
  const pairs = (data?.pairs ?? []).filter((p) => !hiddenOnly || !p.linked);
  const tabs: [Window, string][] = [["90d", "90 days"], ["1y", "1 year"], ["all", "All time"]];

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Co-change map</h1>
          <p className="mt-1 text-dim">Files that are usually committed together. <b className="text-ink">Hidden</b> pairs don't import each other, so they're easy to forget.</p>
        </div>
        <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1">
          {tabs.map(([id, label]) => (
            <button key={id} onClick={() => update({ window: id })}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${range === id ? "bg-ink text-bg" : "text-dim hover:bg-raised hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? <Loading label="Reading git history…" /> : error ? <ErrorBox message={error} /> : data && (
        <>
          {data.shallow && (
            <div className="flex items-start gap-2 rounded-xl border border-c-amber/40 bg-c-amber/10 p-3 text-sm text-c-amber">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" /> Shallow clone: most history is missing. Run <code className="font-mono">git fetch --unshallow</code>.
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Commits analysed" value={fmt(data.commitsUsed)} hint={`${data.bulkSkipped} bulk commits skipped`} />
            <Stat label="Coupled pairs" value={fmt(data.totalPairs)} hint={`changed together ≥ ${data.minShared} times`} />
            <Stat label="Hidden coupling" value={fmt(data.hiddenPairs)} hint="no import between them" />
            <Stat label="Files involved" value={fmt(files.length)} hint={data.totalPairs > data.pairs.length ? `in the top ${data.pairs.length} pairs` : undefined} />
          </div>

          <Panel title="What changes with…">
            <div className="space-y-4 p-4">
              <div className="relative">
                <label className="flex items-center gap-2 rounded-lg border border-line bg-bg px-3 focus-within:border-accent">
                  <Search size={15} className="text-dim" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a file name…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
                </label>
                {matches.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
                    {matches.map((f) => (
                      <li key={f}><button onClick={() => { update({ file: f }); setQ(""); }} className="block w-full px-3 py-1.5 text-left font-mono text-xs hover:bg-raised">{f}</button></li>
                    ))}
                  </ul>
                )}
              </div>
              {selected ? <PartnerView key={`${selected}-${range}`} file={selected} range={range} onSelect={(f) => update({ file: f })} />
                : <p className="text-sm text-dim">Pick a file, or click a pair below.</p>}
            </div>
          </Panel>

          <Panel
            title="Strongest pairs"
            right={
              <label className="flex items-center gap-2 text-xs text-dim">
                <input type="checkbox" checked={hiddenOnly} onChange={(e) => update({ hidden: e.target.checked ? "1" : null })} className="accent-[var(--color-accent)]" />
                hidden coupling only
              </label>
            }
          >
            {pairs.length === 0 ? (
              <p className="p-4 text-sm text-dim">No pairs changed together at least {data.minShared} times in this window.</p>
            ) : (
              <ul className="divide-y divide-line">
                {pairs.slice(0, 80).map((p) => (
                  <li key={`${p.a}|${p.b}`} className="grid grid-cols-[1fr_auto] items-center gap-3 px-4 py-2 hover:bg-raised">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <button onClick={() => update({ file: p.a })} className="truncate hover:text-accent" title={p.a}>{short(p.a)}</button>
                        <span className="shrink-0 text-faint">↔</span>
                        <button onClick={() => update({ file: p.b })} className="truncate hover:text-accent" title={p.b}>{short(p.b)}</button>
                      </div>
                      <div className="mt-0.5 text-[11px] text-faint">
                        {p.shared} shared commits · {p.confAB}% of {short(p.a)}'s, {p.confBA}% of {short(p.b)}'s
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.linked
                        ? <span className="inline-flex items-center gap-1 text-[11px] text-faint"><Link2 size={12} /> imports</span>
                        : <Badge tone="warn"><EyeOff size={11} className="mr-1" />hidden</Badge>}
                      <div className="h-1.5 w-20 rounded-full bg-raised" title={`Coupling ${p.degree}%`}>
                        <div className="h-1.5 rounded-full bg-c-amber" style={{ width: `${p.degree}%` }} />
                      </div>
                      <span className="w-9 text-right font-mono text-xs">{p.degree}%</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <p className="text-xs text-faint">Coupling = shared commits ÷ average commits of the two files. Commits touching more than 30 files and lockfiles are ignored.</p>
        </>
      )}
    </div>
  );
}
