import { useState } from "react";
import { Download, FileCode2, Loader2, ShieldCheck } from "lucide-react";
import { api, fmtBytes } from "../lib/api";
import { useRepo } from "../lib/repo";
import { ErrorBox, Panel } from "../components/ui";

const SECTIONS: [string, string, string][] = [
  ["overview", "Overview", "files, lines, languages, stack"],
  ["run", "How to run", "steps and environment variable names"],
  ["architecture", "Architecture", "folder diagram, hub files, cycles"],
  ["api", "API routes", "every endpoint"],
  ["data", "Data model", "entities and relations"],
  ["hotspots", "Hotspots", "most-changed large files"],
  ["ownership", "Ownership", "people's names and knowledge risks"],
  ["quality", "Code health", "dead code and docs drift"],
  ["security", "Security", "secret scan summary (values never included)"],
  ["start", "Getting started", "reading order and good first files"],
];

interface Report { html: string; bytes: number; sections: string[] }

export function HtmlReport() {
  const { repo } = useRepo();
  const [picked, setPicked] = useState<string[]>(SECTIONS.map(([id]) => id));
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const build = async () => {
    setBusy(true); setError(null);
    try { setReport(await api<Report>("/tools/report", { method: "POST", body: JSON.stringify({ sections: picked }) })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const download = () => {
    if (!report) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([report.html], { type: "text/html" }));
    a.download = `${repo?.name ?? "repo"}-repomind-report.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">HTML report</h1>
        <p className="mt-1 text-dim">The whole analysis in one file anyone can open offline, no RepoMind needed. Share it with your team or attach it to a PR.</p>
      </div>

      <Panel title="Include">
        <div className="space-y-4 p-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {SECTIONS.map(([id, label, hint]) => (
              <label key={id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${picked.includes(id) ? "border-accent/50 bg-accent/5" : "border-line"}`}>
                <input type="checkbox" checked={picked.includes(id)} onChange={() => toggle(id)} className="mt-0.5 accent-[var(--color-accent)]" />
                <span><span className="block text-sm font-semibold">{label}</span><span className="block text-xs text-dim">{hint}</span></span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-xs text-dim"><ShieldCheck size={14} className="text-c-green" /> No scripts, no external requests, all repo text escaped. Safe to share.</span>
            <button onClick={build} disabled={busy || !picked.length} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <FileCode2 size={15} />} Build report
            </button>
          </div>
        </div>
      </Panel>

      {error && <ErrorBox message={error} />}

      {report && !busy && (
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="flex items-center justify-between gap-3 border-b border-line bg-panel px-4 py-2">
            <span className="text-sm"><b>{repo?.name}-repomind-report.html</b> <span className="text-dim">· {fmtBytes(report.bytes)} · {report.sections.length} sections</span></span>
            <button onClick={download} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink"><Download size={14} /> Download</button>
          </div>
          {/* sandbox="" = no scripts, no forms, no navigation of this page: the report is display-only */}
          <iframe title="Report preview" sandbox="" srcDoc={report.html} className="h-[75vh] w-full bg-white" />
        </div>
      )}
    </div>
  );
}
