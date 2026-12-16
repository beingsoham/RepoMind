import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ChevronDown, ChevronRight, FlaskConical, Info, Search, ShieldCheck } from "lucide-react";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

type Window = "90d" | "1y" | "all";
type Level = "high" | "medium" | "low";
interface Gap {
  path: string; lang: string; kind: "code" | "ui"; coverage: "indirect" | "none"; testedBy: string[];
  dependents: number; directDependents: number; commits: number; lines: number; score: number; level: Level;
  reasons: string[]; exports: string[]; suggestedTest: string; skeleton: string;
}
interface Data {
  window: Window; hasGit: boolean; frameworks: string[];
  summary: { sourceFiles: number; testFiles: number; direct: number; indirect: number; none: number; directPct: number; reachedPct: number; skipped: { typesOnly: number; config: number } };
  gaps: Gap[];
}

const LEVEL: Record<Level, { label: string; color: string }> = {
  high: { label: "High", color: "var(--color-c-rose)" },
  medium: { label: "Medium", color: "var(--color-c-amber)" },
  low: { label: "Low", color: "var(--color-c-slate)" },
};
const PAGE = 25;

function GapRow({ g }: { g: Gap }) {
  const [open, setOpen] = useState(false);
  const c = LEVEL[g.level].color;
  return (
    <div className={`overflow-hidden rounded-xl border bg-panel transition ${open ? "border-faint" : "border-line"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-raised">
        <span className="flex h-11 w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg text-[#141519]" style={{ background: c, boxShadow: "inset 0 1px 0 rgb(255 255 255 / .4), inset 0 -1px 0 rgb(0 0 0 / .2)" }} title={`${LEVEL[g.level].label} risk`}>
          <span className="text-base font-black leading-none">{g.score}</span>
          <span className="text-[7px] font-extrabold uppercase leading-none tracking-wider opacity-70">risk</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[13px] font-semibold">{g.path}</span>
          <span className="block truncate text-xs text-dim">{g.reasons.join(" · ")}</span>
        </span>
        <span className="hidden shrink-0 gap-1.5 sm:flex">
          <Chip label={`${g.dependents}`} hint="files depend on it" />
          {g.commits > 0 && <Chip label={`${g.commits}×`} hint="commits in this period" />}
          <Chip label={`${g.lines}`} hint="lines" />
        </span>
        {open ? <ChevronDown size={15} className="shrink-0 text-faint" /> : <ChevronRight size={15} className="shrink-0 text-faint" />}
      </button>
      {open && (
        <div className="space-y-4 border-t border-line p-4 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <Link to={fileLink(g.path)} className="text-accent hover:underline">Open file →</Link>
            <Link to={`/tools/blast-radius?file=${encodeURIComponent(g.path)}`} className="text-accent hover:underline">Blast radius →</Link>
            <Link to={`/tools/dependency-graph?file=${encodeURIComponent(g.path)}`} className="text-accent hover:underline">Who imports it →</Link>
          </div>
          {g.coverage === "indirect" && g.testedBy.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold text-faint">Only reached indirectly by</div>
              {g.testedBy.map((t) => <Link key={t} to={fileLink(t)} className="block truncate font-mono text-xs hover:text-accent">{t}</Link>)}
            </div>
          )}
          {g.exports.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold text-faint">Worth testing: what it exports</div>
              <div className="flex flex-wrap gap-1.5">{g.exports.map((e) => <span key={e} className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-xs">{e}</span>)}</div>
            </div>
          )}
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-semibold text-faint">Start here: <span className="font-mono font-normal text-ink">{g.suggestedTest}</span></span>
              <CopyButton text={g.skeleton} label="Copy skeleton" />
            </div>
            <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs leading-relaxed">{g.skeleton}</pre>
            <p className="mt-1 text-[11px] text-faint">TODO tests only: they don't fail, they just show up as pending until you fill them in.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ label, hint }: { label: string; hint: string }) {
  return <span title={hint} className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-dim">{label}</span>;
}

export function TestGaps() {
  const [range, setRange] = useState<Window>("1y");
  const { data, error, loading } = useApi<Data>(`/tools/testgaps?window=${range}`);
  const [tab, setTab] = useState<"none" | "indirect">("none");
  const [q, setQ] = useState("");
  const [hideUi, setHideUi] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.gaps ?? []).filter((g) => g.coverage === tab && (!hideUi || g.kind === "code") && (!needle || g.path.toLowerCase().includes(needle)));
  }, [data, tab, q, hideUi]);

  if (loading && !data) return <Loading label="Finding untested code…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;
  const s = data.summary;
  const counts = {
    none: data.gaps.filter((g) => g.coverage === "none" && (!hideUi || g.kind === "code")).length,
    indirect: data.gaps.filter((g) => g.coverage === "indirect" && (!hideUi || g.kind === "code")).length,
  };
  const pct = (n: number) => (s.sourceFiles ? (n / s.sourceFiles) * 100 : 0);
  const checklist = ["# Test gaps", "", ...list.slice(0, 10).map((g) => `- [ ] \`${g.path}\` (risk ${g.score}): ${g.reasons[0]}; add \`${g.suggestedTest}\``)].join("\n");

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Test gaps</h1>
          <p className="mt-1 text-dim">Risky files that no test covers, ranked by how many files depend on them, how often they change and how big they are.</p>
        </div>
        {data.hasGit && (
          <div className="inline-flex rounded-xl border border-line bg-panel p-1 text-sm" title="Time window used for how often files change">
            {([["90d", "90 days"], ["1y", "1 year"], ["all", "All time"]] as const).map(([v, label]) => (
              <button key={v} onClick={() => { setRange(v); setShown(PAGE); }} className={`rounded-lg px-3 py-1.5 ${range === v ? "bg-ink font-semibold text-bg" : "text-dim hover:text-ink"}`}>{label}</button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-line bg-panel p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <span className="text-5xl font-black tracking-tighter">{s.reachedPct}%</span>
            <span className="text-dim">of {s.sourceFiles} source files are reached by a test</span>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-dim">
            <span><b className="text-ink">{s.testFiles}</b> test files</span>
            <span><b className="text-ink">{data.frameworks.join(", ") || "no framework found"}</b></span>
            <span title="Files with only types or re-exports, and config files, aren't counted">{s.skipped.typesOnly + s.skipped.config} skipped</span>
          </div>
        </div>
        <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-raised">
          <div title={`${s.direct} tested directly`} style={{ width: `${pct(s.direct)}%`, background: "var(--color-c-green)" }} className="border-r-2 border-panel" />
          <div title={`${s.indirect} only indirectly`} style={{ width: `${pct(s.indirect)}%`, background: "var(--color-c-amber)" }} className="border-r-2 border-panel" />
          <div title={`${s.none} untested`} style={{ width: `${pct(s.none)}%`, background: "var(--color-c-rose)" }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-xs">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-c-green" /> <b>{s.direct}</b> tested directly</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-c-amber" /> <b>{s.indirect}</b> only reached through other modules</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-c-rose" /> <b>{s.none}</b> untested</span>
        </div>
      </div>

      {s.testFiles === 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-c-amber/40 bg-c-amber/10 p-3 text-sm">
          <FlaskConical size={16} className="mt-0.5 shrink-0 text-c-amber" /> No test files were found, so every file counts as untested. The list below is a good order to start in: riskiest first.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-line bg-panel p-1 text-sm">
          {([["none", `Untested (${counts.none})`], ["indirect", `Only indirect (${counts.indirect})`]] as const).map(([v, label]) => (
            <button key={v} onClick={() => { setTab(v); setShown(PAGE); }} className={`rounded-lg px-3 py-1.5 ${tab === v ? "bg-ink font-semibold text-bg" : "text-dim hover:text-ink"}`}>{label}</button>
          ))}
        </div>
        <label className="flex min-w-56 flex-1 items-center gap-2 rounded-xl border border-line bg-panel px-3 focus-within:border-accent">
          <Search size={15} className="text-dim" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="Filter by path…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-dim"><input type="checkbox" checked={hideUi} onChange={(e) => { setHideUi(e.target.checked); setShown(PAGE); }} /> Hide UI components</label>
        <CopyButton text={checklist} label="Top 10 as checklist" />
      </div>

      <div className="space-y-2">
        {list.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-c-green/40 bg-c-green/10 p-5 text-sm">
            <ShieldCheck size={20} className="text-c-green" /> {q || hideUi ? "Nothing matches these filters." : tab === "none" ? "Every source file is reached by at least one test." : "No files are covered only indirectly."}
          </div>
        ) : list.slice(0, shown).map((g) => <GapRow key={g.path} g={g} />)}
        {list.length > shown && (
          <button onClick={() => setShown(shown + PAGE)} className="w-full rounded-xl border border-line py-2 text-sm text-dim hover:text-ink">Show {Math.min(PAGE, list.length - shown)} more ({list.length - shown} left)</button>
        )}
      </div>

      <Panel title={<span className="flex items-center gap-1.5"><Info size={14} /> How to read this</span>}>
        <ul className="list-disc space-y-1.5 p-4 pl-9 text-sm text-dim">
          <li><b className="text-ink">Tested directly:</b> a test imports the file (or is named after it, or it's a Go package with tests, or a Rust file with a <code className="font-mono text-xs">#[cfg(test)]</code> module).</li>
          <li><b className="text-ink">Only indirect:</b> a test reaches it through other modules within 3 imports. It runs, but nothing targets it, so its risk counts half.</li>
          <li>This is an <b className="text-ink">import-based estimate</b>, not line coverage: RepoMind never runs your code. Use it to decide where to look first, then use a coverage tool for exact numbers.</li>
        </ul>
      </Panel>
    </div>
  );
}
