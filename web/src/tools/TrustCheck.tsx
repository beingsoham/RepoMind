import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ChevronDown, ChevronRight, CircleCheck, CircleMinus, Info, OctagonAlert, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert } from "lucide-react";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

type Severity = "critical" | "high" | "medium" | "low" | "info";
interface Finding {
  rule: string; check: string; severity: Severity; title: string; why: string; advice?: string;
  file: string; line?: number; snippet?: string; detail?: string; count: number;
}
interface Check { id: string; name: string; what: string; status: "ok" | "found" | "skipped"; findings: number; note?: string }
interface Data {
  verdict: "danger" | "review" | "caution" | "clean"; headline: string; summary: string;
  counts: Record<Severity, number>; findings: Finding[]; more: { rule: string; title: string; extra: number }[];
  checks: Check[]; safeSteps: { title: string; detail?: string; command?: string }[];
  scanned: { files: number; bytes: number; skippedLarge: number; truncated: boolean };
}

const SEV: Record<Severity, { label: string; color: string }> = {
  critical: { label: "Critical", color: "var(--color-c-rose)" },
  high: { label: "High", color: "var(--color-c-orange)" },
  medium: { label: "Medium", color: "var(--color-c-amber)" },
  low: { label: "Low", color: "var(--color-c-blue)" },
  info: { label: "Info", color: "var(--color-c-slate)" },
};
const ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];
const VERDICT = {
  danger: { color: "var(--color-c-rose)", icon: OctagonAlert },
  review: { color: "var(--color-c-orange)", icon: ShieldAlert },
  caution: { color: "var(--color-c-amber)", icon: TriangleAlert },
  clean: { color: "var(--color-c-green)", icon: ShieldCheck },
} as const;

function SevBadge({ s }: { s: Severity }) {
  return <span className="inline-block w-[66px] shrink-0 rounded-md px-1.5 py-0.5 text-center text-[11px] font-bold text-[#141519]" style={{ background: SEV[s].color }}>{SEV[s].label}</span>;
}

function FindingRow({ f }: { f: Finding }) {
  const [open, setOpen] = useState(f.severity === "critical");
  return (
    <div className={`overflow-hidden rounded-xl border bg-panel transition ${open ? "border-faint" : "border-line"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-raised">
        <SevBadge s={f.severity} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{f.title}</span>
          <span className="block truncate font-mono text-xs text-dim">{f.file}{f.line ? `:${f.line}` : ""}{f.count > 1 ? ` · ${f.count} places` : ""}</span>
        </span>
        {open ? <ChevronDown size={15} className="mt-1 shrink-0 text-faint" /> : <ChevronRight size={15} className="mt-1 shrink-0 text-faint" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-4 text-sm">
          {f.snippet && (
            <div>
              <div className="mb-1 text-xs font-semibold text-faint">What was found</div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-bg p-3 font-mono text-xs">{f.snippet}</pre>
            </div>
          )}
          {f.detail && <p className="text-xs text-dim">{f.detail}</p>}
          <p className="text-dim"><b className="text-ink">Why it matters:</b> {f.why}</p>
          {f.advice && <p className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2"><b>What to do:</b> {f.advice}</p>}
          {!f.file.startsWith(".git") && f.file !== "node_modules/" && (
            <Link to={fileLink(f.file, f.line)} className="inline-block text-xs text-accent hover:underline">Open the file →</Link>
          )}
        </div>
      )}
    </div>
  );
}

export function TrustCheck() {
  const { data, error, loading } = useApi<Data>("/tools/trust");
  const [sev, setSev] = useState<Severity | "all">("all");
  const [check, setCheck] = useState<string | null>(null);

  const list = useMemo(() => (data?.findings ?? []).filter((f) => (sev === "all" || f.severity === sev) && (!check || f.check === check)), [data, sev, check]);
  if (loading && !data) return <Loading label="Reading the repository (nothing is run)…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const v = VERDICT[data.verdict];
  const worst = (id: string): Severity | null => ORDER.find((s) => data.findings.some((f) => f.check === id && f.severity === s)) ?? null;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Repo trust check</h1>
        <p className="mt-1 text-dim">Is this repository safe to open and run? Reads the files for the tricks used in fake job-test repos and supply-chain attacks. Nothing is executed.</p>
      </div>

      <div className="rounded-2xl border p-5" style={{ borderColor: `color-mix(in oklab, ${v.color} 55%, transparent)`, background: `color-mix(in oklab, ${v.color} 9%, var(--color-panel))` }}>
        <div className="flex items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-[#141519]" style={{ background: v.color, boxShadow: "inset 0 1px 0 rgb(255 255 255 / .45), inset 0 -1.5px 0 rgb(0 0 0 / .2)" }}><v.icon size={28} strokeWidth={2.2} /></span>
          <div className="min-w-0">
            <div className="text-2xl font-black tracking-tight" style={{ color: v.color }}>{data.headline}</div>
            <p className="mt-1 text-sm leading-relaxed text-dim">{data.summary}</p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {ORDER.filter((s) => data.counts[s] > 0).map((s) => (
            <button key={s} onClick={() => setSev(sev === s ? "all" : s)} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 text-sm transition ${sev === s ? "border-ink bg-ink/10" : "border-line hover:border-faint"}`}>
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SEV[s].color }} /> <b>{data.counts[s]}</b> {SEV[s].label.toLowerCase()}
            </button>
          ))}
          {ORDER.every((s) => data.counts[s] === 0) && <span className="text-sm text-dim">No findings.</span>}
          <span className="ml-auto text-xs text-faint">{data.scanned.files.toLocaleString()} files read{data.scanned.truncated ? " (limit reached)" : ""}{data.scanned.skippedLarge ? ` · ${data.scanned.skippedLarge} too large to read` : ""}</span>
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold text-dim">What was checked</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.checks.map((c) => {
            const w = worst(c.id);
            const color = c.status === "skipped" ? "var(--color-faint)" : w ? SEV[w].color : "var(--color-c-green)";
            const Icon = c.status === "skipped" ? CircleMinus : c.status === "ok" ? CircleCheck : w === "info" ? Info : TriangleAlert;
            return (
              <button key={c.id} disabled={c.findings === 0} onClick={() => setCheck(check === c.id ? null : c.id)}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition disabled:cursor-default ${check === c.id ? "border-ink bg-raised" : "border-line bg-panel enabled:hover:border-faint"}`}>
                <Icon size={17} className="mt-0.5 shrink-0" style={{ color }} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{c.name}{c.findings > 0 && <span className="ml-2 rounded-md bg-raised px-1.5 py-px font-mono text-[11px] font-semibold text-dim">{c.findings}</span>}</span>
                  <span className="block text-xs text-dim">{c.note ?? c.what}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {data.findings.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-dim">Findings {list.length !== data.findings.length && <span className="font-normal text-faint">· showing {list.length} of {data.findings.length}</span>}</h2>
            {(sev !== "all" || check) && <button onClick={() => { setSev("all"); setCheck(null); }} className="text-xs text-accent hover:underline">Clear filters</button>}
          </div>
          {list.map((f) => <FindingRow key={`${f.rule}:${f.file}`} f={f} />)}
          {data.more.length > 0 && <p className="text-xs text-faint">Also: {data.more.map((m) => `${m.extra} more "${m.title}"`).join(", ")} (not listed).</p>}
        </div>
      )}

      <Panel title={<span className="flex items-center gap-1.5"><ShieldQuestion size={14} /> A safer way to open it</span>}>
        <ol className="divide-y divide-line">
          {data.safeSteps.map((s, i) => (
            <li key={s.title} className="flex items-start gap-3 px-4 py-3 text-sm">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-bg">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{s.title}</div>
                {s.detail && <div className="text-xs text-dim">{s.detail}</div>}
                {s.command && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-1.5">
                    <code className="break-all font-mono text-xs">{s.command}</code><CopyButton text={s.command} />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title={<span className="flex items-center gap-1.5"><Info size={14} /> What this can't tell you</span>}>
        <ul className="list-disc space-y-1.5 p-4 pl-9 text-sm text-dim">
          <li><b className="text-ink">"Nothing alarming found" is not "safe".</b> These are static checks for common tricks. New or well-hidden code can slip through.</li>
          <li>Findings are <b className="text-ink">signals, not verdicts</b>. Plenty of honest projects have install scripts or a build.rs; each one says why it matters so you can judge.</li>
          <li>It never runs anything, so it can't see what code does at runtime, or what a downloaded file contains. Dependencies are checked by name and (if the OSV database is installed) against known-malware advisories, not by reading their code.</li>
        </ul>
      </Panel>
    </div>
  );
}
