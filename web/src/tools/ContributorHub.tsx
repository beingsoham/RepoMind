import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ChevronDown, ChevronRight, CircleCheck, Clock, Download, FileText, GitBranch, ListChecks, Search, Sparkles, Terminal, UserRound, Users } from "lucide-react";
import { api, useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

type Kind = "starter" | "docs-fix" | "document" | "todo" | "tests";
interface Task { id: string; kind: Kind; title: string; file: string; line?: number; detail: string; language: string | null; minutes: number; difficulty: "easy" | "medium" | "hard"; steps: string[] }
interface Tasks { tasks: Task[]; counts: Record<Kind, number>; languages: { name: string; tasks: number }[]; testCommand: string | null }
interface Step { title: string; commands: string[]; note?: string }
interface Setup {
  name: string; remote: string | null; defaultBranch: string | null; commitStyle: string | null;
  steps: Step[]; checks: { label: string; status: "ok" | "warn" | "fail" | "info"; detail: string }[];
  checklist: { text: string; command?: string }[];
}
interface Person { name: string; share: number; commits: number; recentCommits: number; lastActive: number; active: boolean }
interface Who {
  path: string; kind: "file" | "folder"; files: number; hasCodeowners: boolean; quiet: boolean; notes: string[];
  reviewers: { owners: string[]; pattern: string; source: string; line: number } | null;
  people: Person[]; askFirst: Person[];
  activity: { commits: number; recent90: number; lastChanged: number | null; contributors: number; busFactor: number };
}
interface Match { path: string; score: number; reasons: string[]; lines: { line: number; text: string }[]; tests: string[]; dependents: number; owner: string | null; namedInIssue: boolean }
interface Issue { confidence: "high" | "medium" | "low"; terms: string[]; branch: string; results: Match[]; filesScanned: number; notes: string[] }
interface Doc { filename: string; content: string; exists: boolean }

const KINDS: Record<Kind, { label: string; hint: string; color: string }> = {
  starter: { label: "First change", hint: "A small, safe file", color: "var(--color-c-lime)" },
  "docs-fix": { label: "Fix docs", hint: "Docs that are out of date", color: "var(--color-c-cyan)" },
  document: { label: "Explain code", hint: "Exported code with no comment", color: "var(--color-c-blue)" },
  todo: { label: "TODO note", hint: "Left by a previous author", color: "var(--color-c-amber)" },
  tests: { label: "Add tests", hint: "No test reaches this file", color: "var(--color-c-violet)" },
};
// Most inviting first: a safe first file, stale docs, a real note, tests, then comments.
const ORDER: Kind[] = ["starter", "docs-fix", "todo", "tests", "document"];
const DIFF_TONE = { easy: "ok", medium: "warn", hard: "fail" } as const;
const TABS = [
  { id: "tasks", label: "Find a task", icon: Sparkles },
  { id: "setup", label: "Set up", icon: Terminal },
  { id: "who", label: "Who to ask", icon: Users },
  { id: "issue", label: "From an issue", icon: Search },
  { id: "doc", label: "CONTRIBUTING.md", icon: FileText },
] as const;
type TabId = (typeof TABS)[number]["id"];

const when = (unix: number | null) => {
  if (!unix) return "never";
  const d = Math.round((Date.now() / 1000 - unix) / 86400);
  return d < 1 ? "today" : d === 1 ? "yesterday" : d < 31 ? `${d} days ago` : d < 365 ? `${Math.round(d / 30)} months ago` : `${(d / 365).toFixed(1)} years ago`;
};
const timeLabel = (m: number) => (m < 60 ? `${m} min` : `${m / 60} h`);

export function ContributorHub() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "tasks") as TabId;
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Contributor hub</h1>
        <p className="mt-1 text-dim">Everything a new contributor needs: what to work on, how to start, who to ask, and where an issue points. Read from the repository itself.</p>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1.5 border-b border-line pb-3">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setParams(t.id === "tasks" ? {} : { tab: t.id }, { replace: true })}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tab === t.id ? "bg-ink text-bg" : "text-dim hover:bg-raised hover:text-ink"}`}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>
      {tab === "tasks" && <TasksTab />}
      {tab === "setup" && <SetupTab />}
      {tab === "who" && <WhoTab />}
      {tab === "issue" && <IssueTab />}
      {tab === "doc" && <DocTab />}
    </div>
  );
}

// ---------- Find a task ----------
function TasksTab() {
  const { data, error, loading } = useApi<Tasks>("/tools/contribute/tasks");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [lang, setLang] = useState("");
  const [budget, setBudget] = useState(0);
  const [diff, setDiff] = useState("");
  const [shown, setShown] = useState(25);

  const list = useMemo(() => (data?.tasks ?? []).filter((t) =>
    (kind === "all" || t.kind === kind) && (!lang || t.language === lang) && (!budget || t.minutes <= budget) && (!diff || t.difficulty === diff))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.minutes - b.minutes), [data, kind, lang, budget, diff]);

  if (loading) return <Loading label="Looking for things to work on…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  if (!data.tasks.length) return <Panel><p className="p-4 text-sm text-dim">No obvious tasks found: no TODO notes, untested files or stale docs. Look at open issues instead.</p></Panel>;
  const select = "rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm";

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-5">
        {(Object.keys(KINDS) as Kind[]).map((k) => (
          <button key={k} onClick={() => { setKind(kind === k ? "all" : k); setShown(25); }} disabled={!data.counts[k]}
            className={`rounded-xl border p-3 text-left transition disabled:opacity-40 ${kind === k ? "border-ink bg-raised" : "border-line bg-panel enabled:hover:border-faint"}`}>
            <div className="text-2xl font-extrabold" style={{ color: KINDS[k].color }}>{data.counts[k]}</div>
            <div className="text-sm font-semibold">{KINDS[k].label}</div>
            <div className="text-xs text-dim">{KINDS[k].hint}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-dim">I have</span>
        <select aria-label="Time available" className={select} value={budget} onChange={(e) => { setBudget(Number(e.target.value)); setShown(25); }}>
          <option value={0}>any amount of time</option><option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={60}>1 hour</option><option value={120}>2 hours</option>
        </select>
        <span className="text-dim">and know</span>
        <select aria-label="Language" className={select} value={lang} onChange={(e) => { setLang(e.target.value); setShown(25); }}>
          <option value="">any language</option>
          {data.languages.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.tasks})</option>)}
        </select>
        <select aria-label="Difficulty" className={select} value={diff} onChange={(e) => { setDiff(e.target.value); setShown(25); }}>
          <option value="">any difficulty</option><option value="easy">easy</option><option value="medium">medium</option><option value="hard">hard</option>
        </select>
        <span className="ml-auto text-xs text-faint">{list.length} task{list.length === 1 ? "" : "s"} · times are rough guesses for someone new to the code</span>
      </div>

      {list.length === 0 ? <Panel><p className="p-4 text-sm text-dim">Nothing matches. Try more time or any language.</p></Panel> : (
        <div className="space-y-2">
          {list.slice(0, shown).map((t) => <TaskRow key={t.id} t={t} />)}
          {list.length > shown && <button onClick={() => setShown(shown + 25)} className="w-full rounded-lg border border-line py-2 text-sm text-dim hover:bg-raised">Show 25 more</button>}
        </div>
      )}
    </div>
  );
}

function TaskRow({ t }: { t: Task }) {
  const [open, setOpen] = useState(false);
  const k = KINDS[t.kind];
  return (
    <div className={`overflow-hidden rounded-xl border bg-panel ${open ? "border-faint" : "border-line"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-raised">
        <span className="mt-0.5 w-[88px] shrink-0 rounded-md px-1.5 py-0.5 text-center text-[11px] font-bold text-[#141519]" style={{ background: k.color }}>{k.label}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t.title}</span>
          <span className="block truncate font-mono text-xs text-dim">{t.file}{t.line ? `:${t.line}` : ""}</span>
        </span>
        <span className="mt-0.5 flex shrink-0 items-center gap-2"><Badge tone={DIFF_TONE[t.difficulty]}>{t.difficulty}</Badge><span className="flex items-center gap-1 text-xs text-dim"><Clock size={12} />{timeLabel(t.minutes)}</span></span>
        {open ? <ChevronDown size={15} className="mt-1 shrink-0 text-faint" /> : <ChevronRight size={15} className="mt-1 shrink-0 text-faint" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-4 text-sm">
          <p className="text-dim">{t.detail}</p>
          <ol className="list-decimal space-y-1 pl-5">{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="flex gap-3 text-xs">
            <Link to={fileLink(t.file, t.line)} className="text-accent hover:underline">Open the file →</Link>
            {t.kind === "tests" && <Link to="/tools/test-gaps" className="text-accent hover:underline">Test Gap Finder →</Link>}
            <Link to={`/tools/contributor-hub?tab=who`} className="text-accent hover:underline">Who to ask →</Link>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Set up ----------
function SetupTab() {
  const { data, error, loading } = useApi<Setup>("/tools/contribute/setup");
  if (loading) return <Loading label="Working out the steps…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  const tone = { ok: "ok", warn: "warn", fail: "fail", info: "neutral" } as const;
  return (
    <div className="space-y-4">
      <Panel title={<span className="flex items-center gap-1.5"><GitBranch size={14} /> From zero to pull request</span>}
        right={<span className="text-xs text-faint">{data.commitStyle === "conventional" ? "commit style: type(scope): summary" : data.remote ?? "no git remote"}</span>}>
        <ol className="divide-y divide-line">
          {data.steps.map((s, i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-3 text-sm">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-bg">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{s.title}</div>
                {s.commands.map((c) => (
                  <div key={c} className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-1.5">
                    <code className="break-all font-mono text-xs">{c}</code><CopyButton text={c} />
                  </div>
                ))}
                {s.note && <div className="mt-1 text-xs text-dim">{s.note}</div>}
              </div>
            </li>
          ))}
        </ol>
      </Panel>
      {data.checks.length > 0 && (
        <Panel title="Your computer">
          <ul className="divide-y divide-line">{data.checks.map((c) => (
            <li key={c.label} className="flex items-start gap-3 px-4 py-2.5 text-sm"><Badge tone={tone[c.status]}>{c.status}</Badge><div><b>{c.label}</b> <span className="text-dim">{c.detail}</span></div></li>
          ))}</ul>
        </Panel>
      )}
      <Panel title={<span className="flex items-center gap-1.5"><ListChecks size={14} /> Before you open the pull request</span>}>
        <ul className="divide-y divide-line">{data.checklist.map((c) => (
          <li key={c.text} className="flex items-center gap-3 px-4 py-2.5 text-sm"><CircleCheck size={15} className="shrink-0 text-faint" /><span className="flex-1">{c.text}</span>{c.command && <code className="rounded border border-line bg-bg px-2 py-0.5 font-mono text-xs">{c.command}</code>}</li>
        ))}</ul>
      </Panel>
    </div>
  );
}

// ---------- Who to ask ----------
function WhoTab() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("q") ?? "";
  const [input, setInput] = useState(asked);
  const { data, error, loading } = useApi<Who>(asked ? `/tools/contribute/who?path=${encodeURIComponent(asked)}` : null);
  const files = useApi<{ files: { path: string }[] }>("/files");
  const folders = useMemo(() => {
    const n = new Map<string, number>();
    for (const f of files.data?.files ?? []) { const [a, b] = f.path.split("/"); if (b) n.set(a, (n.get(a) ?? 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([d]) => d);
  }, [files.data]);
  const go = (p: string) => { setInput(p); setParams({ tab: "who", q: p }, { replace: true }); };
  const submit = (e: FormEvent) => { e.preventDefault(); if (input.trim()) go(input.trim()); };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="src/auth/login.ts or a folder like src/auth" aria-label="File or folder"
          className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 font-mono text-sm" />
        <button className="rounded-lg bg-ink px-4 text-sm font-semibold text-bg">Find</button>
      </form>
      {folders.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-faint">Try:</span>{folders.map((f) => <button key={f} onClick={() => go(f)} className="rounded-md border border-line px-2 py-0.5 font-mono text-dim hover:border-faint hover:text-ink">{f}</button>)}</div>}
      {loading && <Loading label="Reading the history…" />}
      {error && <ErrorBox message={error} />}
      {data && (
        <>
          <div className="grid gap-2 sm:grid-cols-4">
            {[["Changes", data.activity.commits], ["Last 90 days", data.activity.recent90], ["People", data.activity.contributors], ["Last changed", when(data.activity.lastChanged)]].map(([l, v]) => (
              <div key={String(l)} className="rounded-xl border border-line bg-panel p-3"><div className="text-xl font-extrabold">{v}</div><div className="text-xs text-dim">{l}</div></div>
            ))}
          </div>
          {data.reviewers && (
            <Panel title="Reviewers (CODEOWNERS)" right={<span className="font-mono text-xs text-faint">{data.reviewers.source}:{data.reviewers.line}</span>}>
              <div className="flex flex-wrap gap-2 p-4">{data.reviewers.owners.map((o) => <Badge key={o} tone="accent">{o}</Badge>)}<span className="text-xs text-dim">matched by <code>{data.reviewers.pattern}</code></span></div>
            </Panel>
          )}
          <Panel title={<span className="flex items-center gap-1.5"><UserRound size={14} /> {data.askFirst.length ? "Ask first" : "Who knows this code"}</span>} right={<span className="text-xs text-faint">{data.kind === "folder" ? `${data.files} files in ${data.path}` : data.path}</span>}>
            {data.people.length === 0 ? <p className="p-4 text-sm text-dim">No history found for this path.</p> : (
              <ul className="divide-y divide-line">
                {data.people.map((p) => (
                  <li key={p.name} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                    <Badge tone={p.active ? "ok" : "neutral"}>{p.active ? "active" : "quiet"}</Badge>
                    <span className="w-28 text-right text-xs text-dim">{p.recentCommits ? `${p.recentCommits} recent` : `last ${when(p.lastActive)}`}</span>
                    <span className="flex w-24 items-center gap-1.5"><span className="h-1.5 flex-1 rounded-full bg-raised"><span className="block h-full rounded-full bg-accent" style={{ width: `${p.share}%` }} /></span><span className="w-8 text-right text-xs text-dim">{p.share}%</span></span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <ul className="space-y-1 text-xs text-dim">{data.notes.map((n) => <li key={n}>· {n}</li>)}</ul>
        </>
      )}
    </div>
  );
}

// ---------- From an issue ----------
function IssueTab() {
  const [text, setText] = useState("");
  const [res, setRes] = useState<Issue | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setRes(await api<Issue>("/tools/contribute/issue", { method: "POST", body: JSON.stringify({ text }) })); }
    catch (x: any) { setErr(x.message); setRes(null); } finally { setBusy(false); }
  };
  const conf = { high: "ok", medium: "warn", low: "neutral" } as const;
  return (
    <div className="space-y-4">
      <form onSubmit={run} className="space-y-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} maxLength={20000} aria-label="Issue text"
          placeholder={"Paste the issue here: title, description, error message, stack trace.\n\nExample: Login fails with \"TypeError: cannot read token\" at src/auth/session.ts:42 after refreshToken runs"}
          className="w-full rounded-lg border border-line bg-panel px-3 py-2 font-mono text-sm" />
        <div className="flex items-center gap-3">
          <button disabled={busy || text.trim().length < 12} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40">{busy ? "Searching…" : "Find the files"}</button>
          <span className="text-xs text-faint">Runs on your computer. The text is not sent anywhere else.</span>
        </div>
      </form>
      {err && <ErrorBox message={err} />}
      {res && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={conf[res.confidence]}>{res.confidence} confidence</Badge>
            <span className="text-xs text-dim">searched {res.filesScanned.toLocaleString()} files for</span>
            {res.terms.map((t) => <code key={t} className="rounded border border-line bg-panel px-1.5 text-xs">{t}</code>)}
          </div>
          {res.results.map((m) => (
            <div key={m.path} className="rounded-xl border border-line bg-panel p-4">
              <div className="flex items-start gap-3">
                <span className="w-10 shrink-0 text-center text-lg font-extrabold" style={{ color: m.score >= 70 ? "var(--color-c-green)" : m.score >= 40 ? "var(--color-c-amber)" : "var(--color-faint)" }}>{m.score}</span>
                <div className="min-w-0 flex-1">
                  <Link to={fileLink(m.path, m.lines[0]?.line)} className="break-all font-mono text-sm font-semibold hover:text-accent">{m.path}</Link>
                  <div className="mt-0.5 text-xs text-dim">{m.reasons.join(" · ")}</div>
                  {m.lines.length > 0 && <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-bg p-2 font-mono text-xs">{m.lines.map((l) => `${String(l.line).padStart(4)}  ${l.text}`).join("\n")}</pre>}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-dim">
                    <span>{m.dependents} file{m.dependents === 1 ? "" : "s"} depend on it</span>
                    {m.tests.length ? <span>tests: {m.tests.join(", ")}</span> : <span className="text-c-amber">no test found by name</span>}
                    {m.owner && <span>knows it best: {m.owner}</span>}
                    <Link to={`/tools/contributor-hub?tab=who&q=${encodeURIComponent(m.path)}`} className="text-accent hover:underline">who to ask →</Link>
                  </div>
                </div>
              </div>
            </div>
          ))}
          {res.results.length > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-1.5">
              <code className="break-all font-mono text-xs">git switch -c fix/{res.branch}</code><CopyButton text={`git switch -c fix/${res.branch}`} />
            </div>
          )}
          <ul className="space-y-1 text-xs text-dim">{res.notes.map((n) => <li key={n}>· {n}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

// ---------- CONTRIBUTING.md ----------
function DocTab() {
  const { data, error, loading } = useApi<Doc>("/tools/contribute/doc");
  if (loading) return <Loading label="Writing the guide from your repository…" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data.content], { type: "text/markdown" }));
    a.download = data.filename; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-3">
      {data.exists && <div className="rounded-lg border border-c-amber/40 bg-c-amber/10 px-3 py-2 text-sm">This repository already has a contributing guide. Compare this draft with it before replacing anything.</div>}
      <Panel title={data.filename} right={<span className="flex gap-2"><CopyButton text={data.content} label="Copy" /><button onClick={download} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink"><Download size={13} /> Download</button></span>}>
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed">{data.content}</pre>
      </Panel>
      <p className="text-xs text-faint">Built only from files and git history. Nothing is invented. Read it through and edit before you commit it.</p>
    </div>
  );
}
