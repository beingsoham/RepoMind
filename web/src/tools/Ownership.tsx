import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Search, TriangleAlert, UserX, Users } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { Badge, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Share { author: string; share: number }
interface Data {
  shallow: boolean;
  authors: { name: string; share: number; filesOwned: number; commits: number; lastActive: number; inactive: boolean }[];
  areas: { dir: string; files: number; owners: Share[]; busFactor: number; topOwnerInactive: boolean }[];
  files: { path: string; owners: Share[]; busFactor: number; authors: number }[];
  risks: { kind: "single-owner" | "inactive-owner" | "many-single-owners"; dir: string; files: number; owner: string; detail: string }[];
  botsIgnored: number;
}
interface Blame { path: string; totalLines: number; authors: { name: string; lines: number; share: number; lastTouched: number }[] }

const COLORS = ["var(--color-c-blue)", "var(--color-c-green)", "var(--color-c-amber)", "var(--color-c-violet)", "var(--color-c-rose)", "var(--color-c-cyan)", "var(--color-c-orange)", "var(--color-c-lime)"];

function ago(ts: number) {
  const d = Math.floor((Date.now() / 1000 - ts) / 86400);
  return d < 1 ? "today" : d < 31 ? `${d}d ago` : d < 365 ? `${Math.floor(d / 30)}mo ago` : `${(d / 365).toFixed(1)}y ago`;
}

function ShareBar({ owners, color }: { owners: Share[]; color: (a: string) => string }) {
  const rest = Math.max(0, 100 - owners.reduce((s, o) => s + o.share, 0));
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-raised">
      {owners.map((o) => <div key={o.author} title={`${o.author} ${o.share}%`} style={{ width: `${o.share}%`, background: color(o.author) }} />)}
      {rest > 0 && <div className="bg-faint/40" style={{ width: `${rest}%` }} title={`others ${rest}%`} />}
    </div>
  );
}

function BlameView({ file, color }: { file: string; color: (a: string) => string }) {
  const { data, error, loading } = useApi<Blame>(`/tools/ownership/blame?path=${encodeURIComponent(file)}`);
  if (loading) return <Loading label="Running git blame…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={fileLink(file)} className="font-mono text-sm font-semibold hover:text-accent">{file}</Link>
        <span className="text-xs text-faint">{fmt(data.totalLines)} lines today</span>
      </div>
      <ShareBar owners={data.authors.map((a) => ({ author: a.name, share: a.share }))} color={color} />
      <ul className="divide-y divide-line rounded-lg border border-line">
        {data.authors.map((a) => (
          <li key={a.name} className="flex items-center gap-3 px-3 py-1.5 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color(a.name) }} />
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            <span className="font-mono text-xs text-dim">{fmt(a.lines)} lines · {a.share}%</span>
            <span className="w-20 text-right text-xs text-faint">{ago(a.lastTouched)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Ownership() {
  const { data, error, loading } = useApi<Data>("/tools/ownership");
  const [params, setParams] = useSearchParams();
  const selected = params.get("file");
  const [q, setQ] = useState("");
  const [showAllAreas, setShowAllAreas] = useState(false);

  const color = useMemo(() => {
    const index = new Map((data?.authors ?? []).map((a, i) => [a.name, i]));
    return (name: string) => COLORS[(index.get(name) ?? COLORS.length) % COLORS.length];
  }, [data]);

  if (loading) return <Loading label="Reading who changed what…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const active = data.authors.filter((a) => !a.inactive).length;
  const topLevel = data.areas.filter((a) => !a.dir.includes("/"));
  const areas = (showAllAreas ? data.areas : topLevel).slice(0, 40);
  const matches = q.trim() ? data.files.filter((f) => f.path.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 10) : [];

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Ownership</h1>
        <p className="mt-1 text-dim">Who knows each part of the code, and where knowledge sits with a single person.</p>
      </div>

      {data.shallow && (
        <div className="flex items-start gap-2 rounded-xl border border-c-amber/40 bg-c-amber/10 p-3 text-sm text-c-amber">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" /> Shallow clone: most history is missing. Run <code className="font-mono">git fetch --unshallow</code>.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="People" value={data.authors.length} hint={`${active} active in the last 6 months`} />
        <Stat label="Knowledge risks" value={data.risks.length} hint="areas relying on one person" />
        <Stat label="Files analysed" value={fmt(data.files.length)} hint="binaries & lockfiles excluded" />
        <Stat label="Bots ignored" value={data.botsIgnored} />
      </div>

      <Panel title={<span className="flex items-center gap-1.5"><TriangleAlert size={14} className="text-c-amber" /> Knowledge risks</span>}>
        {data.risks.length === 0 ? (
          <p className="p-4 text-sm text-dim">No area depends on a single person. Nice.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.risks.slice(0, 15).map((r) => (
              <li key={r.dir} className="flex items-center gap-3 px-4 py-2">
                {r.kind === "inactive-owner" ? <UserX size={16} className="shrink-0 text-c-rose" /> : <Users size={16} className="shrink-0 text-c-amber" />}
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xs font-semibold">{r.dir}{r.dir === "(root)" ? "" : "/"} <span className="font-sans font-normal text-faint">· {r.files} files</span></div>
                  <div className="text-xs text-dim">{r.detail}</div>
                </div>
                <Badge tone={r.kind === "inactive-owner" ? "fail" : "warn"}>{r.kind === "inactive-owner" ? "owner inactive" : r.kind === "many-single-owners" ? "many bus factor 1" : "bus factor 1"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel
          title="Areas"
          right={
            <label className="flex items-center gap-2 text-xs text-dim">
              <input type="checkbox" checked={showAllAreas} onChange={(e) => setShowAllAreas(e.target.checked)} className="accent-[var(--color-accent)]" />
              include sub-folders
            </label>
          }
        >
          <ul className="divide-y divide-line">
            {areas.map((a) => (
              <li key={a.dir} className="px-4 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs font-semibold">{a.dir}{a.dir === "(root)" ? "" : "/"} <span className="font-sans font-normal text-faint">· {a.files} files</span></span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {a.topOwnerInactive && <Badge tone="fail">owner inactive</Badge>}
                    <Badge tone={a.busFactor <= 1 ? "warn" : "ok"}>bus factor {a.busFactor}</Badge>
                  </span>
                </div>
                <ShareBar owners={a.owners} color={color} />
                <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-dim">
                  {a.owners.slice(0, 3).map((o) => (
                    <span key={o.author} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: color(o.author) }} />{o.author} {o.share}%</span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="People">
          <ul className="max-h-[36rem] divide-y divide-line overflow-y-auto">
            {data.authors.slice(0, 40).map((a) => (
              <li key={a.name} className={`px-4 py-2 ${a.inactive ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color(a.name) }} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</span>
                  <span className="font-mono text-xs">{a.share}%</span>
                </div>
                <div className="mt-0.5 pl-[18px] text-[11px] text-faint">
                  owns {a.filesOwned} file{a.filesOwned === 1 ? "" : "s"} · {a.commits} commits · last active {ago(a.lastActive)}{a.inactive && " · inactive"}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Who wrote this file? (git blame)">
        <div className="space-y-4 p-4">
          <div className="relative">
            <label className="flex items-center gap-2 rounded-lg border border-line bg-bg px-3 focus-within:border-accent">
              <Search size={15} className="text-dim" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a file name…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
            </label>
            {matches.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
                {matches.map((f) => (
                  <li key={f.path}>
                    <button onClick={() => { setParams({ file: f.path }); setQ(""); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left font-mono text-xs hover:bg-raised">
                      {f.path} <span className="text-faint">{f.owners[0]?.author}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {selected ? <BlameView key={selected} file={selected} color={color} /> : <p className="text-sm text-dim">Pick a file to see exactly who wrote its current lines.</p>}
        </div>
      </Panel>
      <p className="text-xs text-faint">
        Knowledge = lines each person changed, weighted by recency (a change from a year ago counts half). Bus factor = the fewest people holding half the knowledge. Inactive = no commits in 180 days.
      </p>
    </div>
  );
}
