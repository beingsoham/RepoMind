import { useMemo, useState } from "react";
import { Download, Loader2, Package, Search, ShieldCheck, X } from "lucide-react";
import { api, useApi, fmt } from "../lib/api";
import { useRepo } from "../lib/repo";
import { CopyButton, ErrorBox, Panel } from "../components/ui";

type Mode = "key" | "focus" | "all";
type Format = "markdown" | "xml";
interface Result {
  content: string; tokens: number; budget: number;
  files: { path: string; tokens: number; reason: string }[];
  skipped: { path: string; reason: string }[];
  redactedLines: number;
}

const BUDGETS: [number, string][] = [[8_000, "8k · small chat"], [32_000, "32k"], [128_000, "128k · most models"], [200_000, "200k"], [1_000_000, "1M · long-context models"]];
const MODES: [Mode, string, string][] = [
  ["key", "Key files", "Manifests, entry points and the most imported and most changed files"],
  ["focus", "Focus on files", "Files you pick, plus what they import and what imports them"],
  ["all", "Everything", "All source files until the budget runs out"],
];

export function ContextPack() {
  const { repo } = useRepo();
  const graph = useApi<{ nodes: { id: string; importedBy: number }[] }>("/tools/graph");
  const [mode, setMode] = useState<Mode>("key");
  const [budget, setBudget] = useState(32_000);
  const [format, setFormat] = useState<Format>("markdown");
  const [includeTests, setIncludeTests] = useState(false);
  const [focus, setFocus] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? (graph.data?.nodes ?? []).filter((n) => n.id.toLowerCase().includes(needle) && !focus.includes(n.id)).slice(0, 10) : [];
  }, [q, graph.data, focus]);

  const build = async () => {
    setBusy(true); setError(null);
    try { setResult(await api<Result>("/tools/contextpack", { method: "POST", body: JSON.stringify({ mode, budget, format, includeTests, focus }) })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const download = () => {
    if (!result) return;
    const blob = new Blob([result.content], { type: format === "xml" ? "application/xml" : "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${repo?.name ?? "repo"}-context.${format === "xml" ? "xml" : "md"}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const pct = result ? Math.min(100, (result.tokens / result.budget) * 100) : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Context pack</h1>
        <p className="mt-1 text-dim">One file with this repo's facts and its most relevant code, sized for any AI chat. Paste it in and ask away.</p>
      </div>

      <Panel>
        <div className="space-y-4 p-4">
          <div className="grid gap-2 sm:grid-cols-3">
            {MODES.map(([id, label, hint]) => (
              <button key={id} onClick={() => setMode(id)}
                className={`rounded-xl border p-3 text-left ${mode === id ? "border-accent/60 bg-accent/10" : "border-line hover:bg-raised"}`}>
                <div className="text-sm font-semibold">{label}</div>
                <div className="mt-0.5 text-xs text-dim">{hint}</div>
              </button>
            ))}
          </div>

          {mode === "focus" && (
            <div className="space-y-2">
              <div className="relative">
                <label className="flex items-center gap-2 rounded-lg border border-line bg-bg px-3 focus-within:border-accent">
                  <Search size={15} className="text-dim" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a file you're working on…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
                </label>
                {matches.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
                    {matches.map((n) => (
                      <li key={n.id}><button onClick={() => { setFocus([...focus, n.id]); setQ(""); }} className="block w-full px-3 py-1.5 text-left font-mono text-xs hover:bg-raised">{n.id}</button></li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {focus.map((f) => (
                  <span key={f} className="inline-flex items-center gap-1 rounded-md border border-line bg-raised py-0.5 pl-2 pr-1 font-mono text-xs">
                    {f}<button onClick={() => setFocus(focus.filter((x) => x !== f))} className="rounded p-0.5 text-faint hover:text-ink" aria-label={`Remove ${f}`}><X size={12} /></button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-dim">
              Budget
              <select value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="h-9 rounded-lg border border-line bg-panel px-2 text-sm text-ink outline-none focus:border-accent">
                {BUDGETS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
              </select>
            </label>
            <div className="inline-flex gap-1 rounded-lg border border-line bg-bg p-0.5 text-xs">
              {(["markdown", "xml"] as const).map((f) => (
                <button key={f} onClick={() => setFormat(f)} className={`rounded-md px-2.5 py-1.5 ${format === f ? "bg-ink font-semibold text-bg" : "text-dim"}`}>{f === "markdown" ? "Markdown" : "XML tags"}</button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm text-dim">
              <input type="checkbox" checked={includeTests} onChange={(e) => setIncludeTests(e.target.checked)} className="accent-[var(--color-accent)]" /> include tests
            </label>
            <button onClick={build} disabled={busy || (mode === "focus" && !focus.length)}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Package size={15} />} Build pack
            </button>
          </div>
        </div>
      </Panel>

      {error && <ErrorBox message={error} />}

      {result && !busy && (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3">
            <div className="min-w-48 flex-1">
              <div className="flex items-baseline justify-between text-sm">
                <span><b>≈{fmt(result.tokens)}</b> <span className="text-dim">of {fmt(result.budget)} tokens</span></span>
                <span className="text-xs text-dim">{result.files.length} files · {fmt(result.content.length)} characters</span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-raised"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${pct}%` }} /></div>
            </div>
            <CopyButton text={result.content} label="Copy" />
            <button onClick={download} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink">
              <Download size={13} /> Download .{format === "xml" ? "xml" : "md"}
            </button>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-c-green/30 bg-c-green/5 p-3 text-xs text-dim">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-c-green" />
            .env files, private keys, lockfiles and generated files are never included.
            {result.redactedLines > 0 ? ` ${result.redactedLines} line${result.redactedLines > 1 ? "s" : ""} flagged by the secret scan ${result.redactedLines > 1 ? "were" : "was"} replaced.` : " The secret scan flagged nothing in the included files."}
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <Panel title={`Included files (${result.files.length})`} right={result.skipped.length > 0 && (
              <button onClick={() => setShowSkipped(!showSkipped)} className="text-xs text-accent hover:underline">{showSkipped ? "hide" : "show"} {result.skipped.length} skipped</button>
            )}>
              <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">
                {result.files.map((f) => (
                  <li key={f.path} className="px-4 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs">{f.path}</span>
                      <span className="shrink-0 font-mono text-[11px] text-faint">≈{fmt(f.tokens)}</span>
                    </div>
                    <div className="text-[11px] text-faint">{f.reason}</div>
                  </li>
                ))}
                {showSkipped && result.skipped.map((s) => (
                  <li key={s.path} className="px-4 py-1.5 opacity-60">
                    <div className="truncate font-mono text-xs line-through">{s.path}</div>
                    <div className="text-[11px] text-faint">{s.reason}</div>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Preview" right={<span className="text-xs text-faint">first 8,000 characters</span>}>
              <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap p-4 font-mono text-[12px] leading-relaxed text-dim">
                {result.content.slice(0, 8000)}{result.content.length > 8000 && "\n…"}
              </pre>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
