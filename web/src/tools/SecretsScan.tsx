import { Link, useSearchParams } from "react-router";
import { History, Info, KeyRound, ShieldCheck, ShieldAlert } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Finding {
  rule: string; description: string; file: string; line: number;
  commit: string | null; author: string | null; date: string | null;
  inCurrentFiles: boolean; confidence: "high" | "low";
}
interface Data { mode: "files" | "history"; engine: "gitleaks" | "builtin"; findings: Finding[]; committedEnvFiles: string[]; note: string | null }

const ruleLabel = (r: string) => r.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export function SecretsScan() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "history" ? "history" : "files";
  const { data, error, loading } = useApi<Data>(`/tools/secrets?mode=${mode}`);

  const high = data?.findings.filter((f) => f.confidence === "high") ?? [];
  const low = data?.findings.filter((f) => f.confidence === "low") ?? [];
  const historyOnly = data?.findings.filter((f) => !f.inCurrentFiles).length ?? 0;
  const envFix = data?.committedEnvFiles.length
    ? `git rm --cached ${data.committedEnvFiles.join(" ")} && printf '\\n.env\\n' >> .gitignore`
    : "";

  const Row = ({ f }: { f: Finding }) => (
    <li className="flex items-start gap-3 px-4 py-2.5 hover:bg-raised">
      <KeyRound size={15} className={`mt-0.5 shrink-0 ${f.confidence === "high" ? "text-c-rose" : "text-c-amber"}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{ruleLabel(f.rule)}</span>
          {f.confidence === "low" && <Badge tone="warn">low confidence: check it</Badge>}
          {mode === "history" && (f.inCurrentFiles ? <Badge tone="fail">still in your files</Badge> : <Badge>only in old commits</Badge>)}
        </div>
        {f.inCurrentFiles
          ? <Link to={fileLink(f.file, f.line)} className="font-mono text-xs text-dim hover:text-accent">{f.file}:{f.line}</Link>
          : <span className="font-mono text-xs text-dim">{f.file}:{f.line}</span>}
        {f.commit && (
          <div className="mt-0.5 font-mono text-[11px] text-faint">
            commit {f.commit.slice(0, 7)}{f.author && ` · ${f.author}`}{f.date && ` · ${new Date(f.date).toLocaleDateString()}`}
          </div>
        )}
      </div>
    </li>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Secrets scan</h1>
          <p className="mt-1 text-dim">API keys, tokens and private keys committed to the code. Values are never shown or stored.</p>
        </div>
        <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1">
          {([["files", "Current files"], ["history", "Full git history"]] as const).map(([id, label]) => (
            <button key={id} onClick={() => setParams(id === "files" ? {} : { mode: id })}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${mode === id ? "bg-ink text-bg" : "text-dim hover:bg-raised hover:text-ink"}`}>
              {id === "history" && <History size={14} />}{label}
            </button>
          ))}
        </div>
      </div>

      {loading ? <Loading label={mode === "history" ? "Scanning every commit… (can take a minute on big repos)" : "Scanning files…"} />
        : error ? <ErrorBox message={error} />
        : data && (
          <>
            {data.note && (
              <div className="flex items-start gap-2 rounded-xl border border-line bg-panel p-3 text-sm text-dim"><Info size={16} className="mt-0.5 shrink-0 text-c-blue" /> {data.note}</div>
            )}
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat label="Likely secrets" value={high.length} hint="known key formats" />
              <Stat label="Possible secrets" value={low.length} hint="random-looking strings" />
              <Stat label="Committed .env files" value={data.committedEnvFiles.length} />
              {mode === "history" ? <Stat label="Only in old commits" value={historyOnly} hint="still exposed if pushed" /> : <Stat label="Engine" value={data.engine === "gitleaks" ? "gitleaks" : "built-in"} />}
            </div>

            {data.findings.length === 0 && data.committedEnvFiles.length === 0 ? (
              <div className="flex items-center gap-3 rounded-xl border border-c-green/40 bg-c-green/10 p-5 text-sm">
                <ShieldCheck size={20} className="text-c-green" />
                No secrets found in {mode === "history" ? "any commit" : "the current files"}.
                {mode === "files" && <button onClick={() => setParams({ mode: "history" })} className="ml-auto text-xs text-accent hover:underline">Also check git history →</button>}
              </div>
            ) : high.length === 0 && data.committedEnvFiles.length === 0 ? (
              <div className="flex items-start gap-2 rounded-xl border border-line bg-panel p-4 text-sm text-dim">
                <Info size={16} className="mt-0.5 shrink-0 text-c-blue" />
                No known key formats found. The strings below only look random; they're often IDs, hashes or encoded data. Open each one to judge.
              </div>
            ) : (
              <div className="rounded-xl border border-c-rose/40 bg-c-rose/5 p-4 text-sm">
                <div className="flex items-center gap-2 font-semibold"><ShieldAlert size={16} className="text-c-rose" /> What to do for each real secret</div>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-dim">
                  <li><b className="text-ink">Rotate it first</b> (revoke and issue a new one). Once it's been pushed, assume it's compromised.</li>
                  <li>Move it out of the code into an environment variable or secret manager.</li>
                  <li>Deleting it from the code, or even from git history, doesn't un-leak it. Rotation does.</li>
                </ol>
              </div>
            )}

            {data.committedEnvFiles.length > 0 && (
              <Panel title=".env files committed to git" right={<CopyButton text={envFix} label="Copy fix" />}>
                <div className="space-y-2 p-4 text-sm">
                  <div className="flex flex-wrap gap-1.5">{data.committedEnvFiles.map((f) => <Badge key={f} tone="fail">{f}</Badge>)}</div>
                  <p className="text-dim">These usually hold real credentials. Stop tracking them and ignore them:</p>
                  <code className="block rounded-lg border border-line bg-bg px-3 py-2 font-mono text-xs">{envFix}</code>
                </div>
              </Panel>
            )}

            {high.length > 0 && <Panel title={`Likely secrets (${high.length})`}><ul className="divide-y divide-line">{high.map((f, i) => <Row key={i} f={f} />)}</ul></Panel>}
            {low.length > 0 && (
              <Panel title={`Possible secrets (${low.length})`} right={<span className="text-xs text-faint">often IDs or hashes, open the file to judge</span>}>
                <ul className="divide-y divide-line">{low.map((f, i) => <Row key={i} f={f} />)}</ul>
              </Panel>
            )}
            <p className="text-xs text-faint">Powered by {data.engine === "gitleaks" ? "gitleaks (150+ rules, honours the repo's .gitleaks.toml)" : "RepoMind's built-in rules"}. Runs locally; nothing is uploaded.</p>
          </>
        )}
    </div>
  );
}
