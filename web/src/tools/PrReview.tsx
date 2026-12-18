import { useState } from "react";
import { Link } from "react-router";
import { ChevronDown, ChevronRight, CircleCheck, GitPullRequest, Info, OctagonAlert, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

type Level = "high" | "medium" | "low";
type Severity = "high" | "medium" | "low" | "info";
interface Signal { id: string; severity: Severity; title: string; why: string; files: string[]; more: number }
interface Data {
  base: { ref: string; label: string; sha: string }; head: { sha: string; branch: string; uncommitted: number };
  level: Level; headline: string;
  summary: { files: number; added: number; removed: number; code: number; tests: number; docs: number; config: number; other: number; deleted: number; renamed: number; truncated: boolean };
  files: { path: string; status: "A" | "M" | "D" | "R"; added: number; removed: number; kind: string }[];
  areas: { dir: string; files: number; added: number; removed: number }[];
  signals: Signal[];
  blast: { risk: Level; affected: number; tests: string[]; testCommand: string | null; reasons: string[]; notInChange: { id: string; with: string; confidence: number }[] } | null;
  tests: { changed: number; sourceChanged: number; untested: { path: string; coverage: "none" | "indirect"; level: Level }[] };
  secrets: { rule: string; description: string; file: string; line: number; confidence: "high" | "low" }[];
  deps: { name: string; change: "added" | "removed" | "changed"; from?: string; to?: string; dev: boolean; flags: string[] }[];
  reviewers: { codeowners: { owner: string; files: number }[]; people: { name: string; files: number; share: number }[]; authors: string[] };
  checklist: string[]; notes: string[]; markdown: string;
}

const SEV: Record<Severity, { label: string; color: string }> = {
  high: { label: "High", color: "var(--color-c-rose)" }, medium: { label: "Medium", color: "var(--color-c-amber)" },
  low: { label: "Low", color: "var(--color-c-blue)" }, info: { label: "Info", color: "var(--color-c-slate)" },
};
const LEVEL = {
  high: { color: "var(--color-c-rose)", icon: OctagonAlert },
  medium: { color: "var(--color-c-amber)", icon: ShieldAlert },
  low: { color: "var(--color-c-green)", icon: ShieldCheck },
} as const;
const STATUS = { A: "added", M: "changed", D: "deleted", R: "renamed" } as const;

const WORKFLOW = `name: RepoMind review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4   # pin to a commit SHA in real use
        with:
          fetch-depth: 0
      - uses: beingsoham/RepoMind@main   # pin to a commit SHA in real use
        with:
          fail-on: never`;

export function PrReview() {
  const [base, setBase] = useState("");
  const refs = useApi<{ branches: string[]; current: string }>("/tools/archdiff/refs");
  const { data, error, loading } = useApi<Data>(`/tools/review${base ? `?base=${encodeURIComponent(base)}` : ""}`);
  const [showFiles, setShowFiles] = useState(false);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">PR review pack</h1>
        <p className="mt-1 text-dim">One report for a change: where the risk is, what tests miss, what is new, and who should review. Reads git and files only; nothing is run.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <GitPullRequest size={15} className="text-dim" />
        <span className="text-dim">Compare</span>
        <b className="font-mono text-xs">{data?.head.branch ?? refs.data?.current ?? "this checkout"}</b>
        <span className="text-dim">with</span>
        <select aria-label="Base branch" value={base} onChange={(e) => setBase(e.target.value)} className="rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs">
          <option value="">main branch (auto)</option>
          {(refs.data?.branches ?? []).map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        {data && data.head.uncommitted > 0 && <span className="text-xs text-faint">includes {data.head.uncommitted} uncommitted change{data.head.uncommitted === 1 ? "" : "s"}</span>}
      </div>

      {loading && <Loading label="Comparing against the base branch…" />}
      {error && <ErrorBox message={error} />}
      {data && !loading && <Report d={data} showFiles={showFiles} setShowFiles={setShowFiles} />}

      <Panel title="Run it on every pull request (GitHub Action)" right={<CopyButton text={WORKFLOW} label="Copy workflow" />}>
        <div className="space-y-2 p-4 text-sm">
          <p className="text-dim">Add this file as <code className="rounded bg-raised px-1 font-mono text-xs">.github/workflows/repomind-review.yml</code>. It posts one comment per pull request and keeps it up to date. It reads the code and never runs it, so it's safe on pull requests from forks (those get the report in the job summary instead of a comment).</p>
          <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs">{WORKFLOW}</pre>
        </div>
      </Panel>
    </div>
  );
}

function Report({ d, showFiles, setShowFiles }: { d: Data; showFiles: boolean; setShowFiles: (v: boolean) => void }) {
  const v = LEVEL[d.level];
  if (!d.summary.files) return <Panel><p className="p-5 text-sm text-dim">{d.headline}. Pick a different base branch, or make a change first.</p></Panel>;
  return (
    <>
      <div className="rounded-2xl border p-5" style={{ borderColor: `color-mix(in oklab, ${v.color} 55%, transparent)`, background: `color-mix(in oklab, ${v.color} 9%, var(--color-panel))` }}>
        <div className="flex items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-[#141519]" style={{ background: v.color, boxShadow: "inset 0 1px 0 rgb(255 255 255 / .45), inset 0 -1.5px 0 rgb(0 0 0 / .2)" }}><v.icon size={28} strokeWidth={2.2} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-2xl font-black tracking-tight" style={{ color: v.color }}>{d.headline}</div>
            <p className="mt-1 text-sm text-dim">
              <b className="text-ink">{d.summary.files}</b> file{d.summary.files === 1 ? "" : "s"} · <span className="text-c-green">+{d.summary.added}</span> <span className="text-c-rose">−{d.summary.removed}</span> · {d.summary.code} code, {d.summary.tests} test, {d.summary.docs} docs, {d.summary.config + d.summary.other} other · since <code className="font-mono text-xs">{d.base.sha.slice(0, 7)}</code> on <code className="font-mono text-xs">{d.base.ref}</code>
            </p>
          </div>
          <CopyButton text={d.markdown} label="Copy PR comment" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card title="Blast radius" tone={d.blast?.risk ?? "low"} big={d.blast ? `${d.blast.affected}` : "–"}
          sub={d.blast ? `other files depend on the changed code${d.blast.tests.length ? ` · ${d.blast.tests.length} test files cover it` : ""}` : "no code changed"} />
        <Card title="Tests" tone={d.tests.untested.some((u) => u.coverage === "none") ? "medium" : "low"} big={`${d.tests.changed}`}
          sub={d.tests.sourceChanged ? `test files changed with ${d.tests.sourceChanged} source files${d.tests.untested.filter((u) => u.coverage === "none").length ? ` · ${d.tests.untested.filter((u) => u.coverage === "none").length} reached by no test` : ""}` : "no source files changed"} />
        <Card title="Secrets" tone={d.secrets.some((s) => s.confidence === "high") ? "high" : d.secrets.length ? "medium" : "low"} big={`${d.secrets.length}`} sub={d.secrets.length ? "possible in the added lines" : "none in the added lines"} />
        <Card title="Dependencies" tone={d.deps.some((x) => x.flags.length && x.change === "added") ? "high" : "low"} big={`${d.deps.filter((x) => x.change === "added").length}`}
          sub={d.deps.length ? `added · ${d.deps.filter((x) => x.change === "changed").length} changed · ${d.deps.filter((x) => x.change === "removed").length} removed` : "no dependency changes"} />
      </div>

      {d.signals.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-dim">Where to look</h2>
          {d.signals.map((s) => <SignalRow key={s.id} s={s} />)}
        </div>
      )}

      {d.secrets.length > 0 && (
        <Panel title="Possible secrets (values are never shown)">
          <ul className="divide-y divide-line">{d.secrets.map((s, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-2 text-sm"><Badge tone={s.confidence === "high" ? "fail" : "warn"}>{s.confidence}</Badge><span className="flex-1">{s.description}</span><Link to={fileLink(s.file, s.line)} className="font-mono text-xs text-accent hover:underline">{s.file}:{s.line}</Link></li>
          ))}</ul>
        </Panel>
      )}

      {d.deps.length > 0 && (
        <Panel title="Dependency changes">
          <ul className="divide-y divide-line">{d.deps.slice(0, 30).map((x) => (
            <li key={x.name + x.change} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
              <Badge tone={x.change === "added" ? (x.flags.length ? "fail" : "accent") : "neutral"}>{x.change}</Badge>
              <code className="font-mono text-xs font-semibold">{x.name}</code>
              <span className="font-mono text-xs text-dim">{x.from && x.to ? `${x.from} → ${x.to}` : x.to ?? x.from}{x.dev ? " · dev" : ""}</span>
              {x.flags.map((f) => <span key={f} className="text-xs text-c-amber">{f}</span>)}
            </li>
          ))}</ul>
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={<span className="flex items-center gap-1.5"><Users size={14} /> Suggested reviewers</span>}>
          {d.reviewers.codeowners.length + d.reviewers.people.length === 0 ? <p className="p-4 text-sm text-dim">No one found. There is no CODEOWNERS file and no active history for these files.</p> : (
            <ul className="divide-y divide-line">
              {d.reviewers.codeowners.map((c) => <li key={c.owner} className="flex items-center gap-3 px-4 py-2 text-sm"><Badge tone="accent">CODEOWNERS</Badge><span className="flex-1 font-mono text-xs">{c.owner}</span><span className="text-xs text-dim">{c.files} file{c.files === 1 ? "" : "s"}</span></li>)}
              {d.reviewers.people.map((p) => <li key={p.name} className="flex items-center gap-3 px-4 py-2 text-sm"><Badge tone="ok">active</Badge><span className="flex-1 font-semibold">{p.name}</span><span className="text-xs text-dim">knows {p.files} of the files</span></li>)}
            </ul>
          )}
          {d.reviewers.authors.length > 0 && <p className="border-t border-line px-4 py-2 text-xs text-faint">Left out because they wrote the change: {d.reviewers.authors.join(", ")}</p>}
        </Panel>
        <Panel title="Reviewer checklist">
          {d.checklist.length === 0 ? <p className="p-4 text-sm text-dim">Nothing specific to check beyond reading the change.</p> : (
            <ul className="divide-y divide-line">{d.checklist.map((c) => <li key={c} className="flex items-start gap-2.5 px-4 py-2 text-sm"><CircleCheck size={15} className="mt-0.5 shrink-0 text-faint" />{c}</li>)}</ul>
          )}
        </Panel>
      </div>

      {d.blast && d.blast.notInChange.length > 0 && (
        <Panel title="Usually changes together, but not in this change">
          <ul className="divide-y divide-line">{d.blast.notInChange.map((c) => <li key={c.id} className="flex items-center gap-3 px-4 py-2 text-sm"><Link to={fileLink(c.id)} className="flex-1 font-mono text-xs hover:text-accent">{c.id}</Link><span className="text-xs text-dim">{c.confidence}% of the time with {c.with.split("/").pop()}</span></li>)}</ul>
        </Panel>
      )}

      <Panel title="Changed files" right={<button onClick={() => setShowFiles(!showFiles)} className="text-xs text-accent hover:underline">{showFiles ? "Hide list" : "Show list"}</button>}>
        <ul className="divide-y divide-line">{d.areas.map((a) => (
          <li key={a.dir} className="flex items-center gap-3 px-4 py-2 text-sm"><span className="flex-1 font-mono text-xs">{a.dir}</span><span className="text-xs text-dim">{a.files} file{a.files === 1 ? "" : "s"}</span><span className="w-24 text-right text-xs"><span className="text-c-green">+{a.added}</span> <span className="text-c-rose">−{a.removed}</span></span></li>
        ))}</ul>
        {showFiles && <ul className="divide-y divide-line border-t border-line">{d.files.map((f) => (
          <li key={f.path} className="flex items-center gap-3 px-4 py-1.5 text-sm"><Badge tone={f.status === "D" ? "fail" : f.status === "A" ? "ok" : "neutral"}>{STATUS[f.status]}</Badge>
            {f.status === "D" ? <span className="flex-1 truncate font-mono text-xs text-dim line-through">{f.path}</span> : <Link to={fileLink(f.path)} className="flex-1 truncate font-mono text-xs hover:text-accent">{f.path}</Link>}
            <span className="w-24 text-right text-xs"><span className="text-c-green">+{f.added}</span> <span className="text-c-rose">−{f.removed}</span></span></li>
        ))}</ul>}
      </Panel>

      {d.notes.length > 0 && <ul className="space-y-1 text-xs text-dim">{d.notes.map((n) => <li key={n} className="flex gap-1.5"><Info size={12} className="mt-0.5 shrink-0" />{n}</li>)}</ul>}
      <p className="text-xs text-faint">Signals to guide a review, not a verdict. RepoMind reads the diff and git history; it can't tell whether the change is correct.</p>
    </>
  );
}

function Card({ title, tone, big, sub }: { title: string; tone: Level; big: string; sub: string }) {
  const color = LEVEL[tone].color;
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2 text-xs font-semibold text-dim"><span className="h-2 w-2 rounded-full" style={{ background: color }} />{title}</div>
      <div className="mt-1 text-3xl font-extrabold" style={{ color }}>{big}</div>
      <div className="text-xs text-dim">{sub}</div>
    </div>
  );
}

function SignalRow({ s }: { s: Signal }) {
  const [open, setOpen] = useState(s.severity === "high");
  return (
    <div className={`overflow-hidden rounded-xl border bg-panel ${open ? "border-faint" : "border-line"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-raised">
        <span className="mt-0.5 inline-block w-[66px] shrink-0 rounded-md px-1.5 py-0.5 text-center text-[11px] font-bold text-[#141519]" style={{ background: SEV[s.severity].color }}>{SEV[s.severity].label}</span>
        <span className="min-w-0 flex-1 text-sm font-semibold">{s.title}</span>
        {open ? <ChevronDown size={15} className="mt-1 shrink-0 text-faint" /> : <ChevronRight size={15} className="mt-1 shrink-0 text-faint" />}
      </button>
      {open && (
        <div className="space-y-2 border-t border-line p-4 text-sm">
          <p className="text-dim">{s.why}</p>
          {s.files.length > 0 && <ul className="space-y-0.5">{s.files.map((f) => <li key={f} className="font-mono text-xs">{f.includes(": ") || !f.includes("/") && !f.includes(".") ? f : <Link to={fileLink(f)} className="hover:text-accent">{f}</Link>}</li>)}{s.more > 0 && <li className="text-xs text-faint">and {s.more} more</li>}</ul>}
        </div>
      )}
    </div>
  );
}
