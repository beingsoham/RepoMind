import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Flame, TriangleAlert } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

type Window = "90d" | "1y" | "all";
interface Hotspot {
  path: string; commits: number; added: number; removed: number; authors: number; topAuthor: string;
  lastChanged: number; lines: number; score: number; kind: "code" | "other";
}
interface Data {
  window: Window; shallow: boolean; commits: number; authors: number;
  firstCommit: number | null; lastCommit: number | null;
  weekly: { week: number; commits: number }[];
  files: Hotspot[];
}

function ago(ts: number) {
  const s = Date.now() / 1000 - ts;
  const d = Math.floor(s / 86400);
  if (d < 1) return "today";
  if (d < 2) return "yesterday";
  if (d < 31) return `${d} days ago`;
  if (d < 365) return `${Math.floor(d / 30)} mo ago`;
  return `${(d / 365).toFixed(1)} y ago`;
}

const heat = (score: number) =>
  score >= 70 ? "var(--color-c-rose)" : score >= 40 ? "var(--color-c-orange)" : score >= 20 ? "var(--color-c-amber)" : "var(--color-faint)";

function WeeklyChart({ weekly }: { weekly: Data["weekly"] }) {
  const max = Math.max(1, ...weekly.map((w) => w.commits));
  const fmtWeek = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <div>
      <div className="flex h-24 items-end gap-[3px]" role="img" aria-label="Commits per week, last 52 weeks">
        {weekly.map((w) => (
          <div key={w.week} className="group relative flex-1">
            <div
              className="rounded-t-sm bg-c-orange/70 transition group-hover:bg-c-orange"
              style={{ height: `${Math.max(w.commits ? 6 : 2, (w.commits / max) * 96)}px`, opacity: w.commits ? 1 : 0.25 }}
            />
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-[11px] shadow-lg group-hover:block">
              {w.commits} commit{w.commits === 1 ? "" : "s"} · week of {fmtWeek(w.week)}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-faint">
        <span>{fmtWeek(weekly[0].week)}</span><span>this week</span>
      </div>
    </div>
  );
}

export function Hotspots() {
  const [params, setParams] = useSearchParams();
  const range = (["90d", "1y", "all"].includes(params.get("window") ?? "") ? params.get("window") : "1y") as Window;
  const [showAll, setShowAll] = useState(false);
  const { data, error, loading } = useApi<Data>(`/tools/hotspots?window=${range}`);

  const tabs: [Window, string][] = [["90d", "90 days"], ["1y", "1 year"], ["all", "All time"]];
  const list = (data?.files ?? []).filter((f) => showAll || f.kind === "code").slice(0, 50);
  const maxChurn = Math.max(1, ...list.map((f) => f.added + f.removed));

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Hotspots</h1>
          <p className="mt-1 text-dim">Files that change often <i>and</i> are big. That's where bugs and effort pile up.</p>
        </div>
        <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1">
          {tabs.map(([id, label]) => (
            <button key={id} onClick={() => setParams({ window: id })}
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
              <TriangleAlert size={16} className="mt-0.5 shrink-0" />
              This is a shallow clone, so most history is missing. Run <code className="font-mono">git fetch --unshallow</code> in the repo for real hotspots.
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Commits" value={fmt(data.commits)} hint={data.firstCommit ? `since ${new Date(data.firstCommit * 1000).toLocaleDateString()}` : "no history in this window"} />
            <Stat label="Authors" value={data.authors} />
            <Stat label="Files changed" value={fmt(data.files.length)} hint="that still exist" />
            <Stat label="Last commit" value={data.lastCommit ? ago(data.lastCommit) : "—"} />
          </div>

          <Panel title="Activity · last 52 weeks">
            <div className="p-4"><WeeklyChart weekly={data.weekly} /></div>
          </Panel>

          <Panel
            title={<span className="flex items-center gap-1.5"><Flame size={14} className="text-c-orange" /> Top hotspots</span>}
            right={
              <label className="flex items-center gap-2 text-xs text-dim">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="accent-[var(--color-accent)]" />
                include docs, config & lockfiles
              </label>
            }
          >
            {list.length === 0 ? (
              <p className="p-4 text-sm text-dim">No changes in this time window.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-faint">
                    <tr className="border-b border-line">
                      <th className="px-4 py-2 font-medium">File</th>
                      <th className="px-2 py-2 text-right font-medium">Score</th>
                      <th className="px-2 py-2 text-right font-medium">Commits</th>
                      <th className="px-2 py-2 font-medium">Churn</th>
                      <th className="px-2 py-2 text-right font-medium">Lines</th>
                      <th className="px-2 py-2 font-medium">Authors</th>
                      <th className="px-4 py-2 text-right font-medium">Last change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((f) => (
                      <tr key={f.path} className="border-b border-line last:border-0 hover:bg-raised">
                        <td className="max-w-80 px-4 py-1.5">
                          <Link to={fileLink(f.path)} className="block truncate font-mono text-xs hover:text-accent" title={f.path}>{f.path}</Link>
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-1.5 w-14 rounded-full bg-raised">
                              <div className="h-1.5 rounded-full" style={{ width: `${f.score}%`, background: heat(f.score) }} />
                            </div>
                            <span className="w-6 text-right font-mono text-xs" style={{ color: heat(f.score) }}>{f.score}</span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-xs">{fmt(f.commits)}</td>
                        <td className="px-2 py-1.5">
                          <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-raised" title={`+${fmt(f.added)} / −${fmt(f.removed)}`}>
                            <div className="bg-c-green" style={{ width: `${(f.added / maxChurn) * 100}%` }} />
                            <div className="bg-c-rose" style={{ width: `${(f.removed / maxChurn) * 100}%` }} />
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-xs text-dim">{f.lines ? fmt(f.lines) : "—"}</td>
                        <td className="px-2 py-1.5 text-xs text-dim" title={`Most commits: ${f.topAuthor}`}>
                          {f.authors} <span className="text-faint">· {f.topAuthor}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-1.5 text-right text-xs text-dim">{ago(f.lastChanged)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <p className="text-xs text-faint">
            Score = how often a file changes × how big it is (log scale), relative to the busiest file. Renames start a file's history fresh.
          </p>
        </>
      )}
    </div>
  );
}
