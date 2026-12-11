import { useState } from "react";
import { Download, Eye, FileCode2, Info, RefreshCw } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading } from "../components/ui";
import { Markdown } from "../components/Markdown";

interface Doc { id: string; filename: string; title: string; content: string; exists: boolean }

function save(filename: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/markdown" }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function DocsGenerator() {
  const { data, error, loading, reload } = useApi<{ docs: Doc[] }>("/tools/docs");
  const [active, setActive] = useState("readme");
  const [view, setView] = useState<"preview" | "source">("preview");

  if (loading) return <Loading label="Writing docs from the analysis…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;
  const doc = data.docs.find((d) => d.id === active) ?? data.docs[0];

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Docs generator</h1>
          <p className="mt-1 text-dim">Draft docs written only from facts RepoMind can verify. Where it can't know something, it leaves a placeholder instead of guessing.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={reload} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink"><RefreshCw size={14} /> Regenerate</button>
          <button onClick={() => data.docs.forEach((d, i) => setTimeout(() => save(d.filename, d.content), i * 300))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-bg"><Download size={14} /> Download all ({data.docs.length})</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {data.docs.map((d) => (
          <button key={d.id} onClick={() => setActive(d.id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm ${d.id === doc.id ? "border-ink bg-ink text-bg" : "border-line text-dim hover:text-ink"}`}>
            {d.filename}
            {d.exists && <span className={`rounded px-1 font-sans text-[10px] ${d.id === doc.id ? "bg-bg/20" : "bg-c-amber/15 text-c-amber"}`}>exists</span>}
          </button>
        ))}
      </div>

      {doc.exists && (
        <div className="flex items-start gap-2 rounded-xl border border-c-amber/40 bg-c-amber/10 p-3 text-sm text-dim">
          <Info size={16} className="mt-0.5 shrink-0 text-c-amber" />
          The repo already has a {doc.filename}. Use this draft to fill gaps rather than replace it, because your file likely has context RepoMind can't know.
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
          <div className="inline-flex gap-1 rounded-lg border border-line bg-bg p-0.5 text-xs">
            <button onClick={() => setView("preview")} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${view === "preview" ? "bg-ink font-semibold text-bg" : "text-dim"}`}><Eye size={12} /> Preview</button>
            <button onClick={() => setView("source")} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${view === "source" ? "bg-ink font-semibold text-bg" : "text-dim"}`}><FileCode2 size={12} /> Markdown</button>
          </div>
          <div className="flex items-center gap-2">
            <Badge>{doc.content.split("\n").length} lines</Badge>
            <CopyButton text={doc.content} label="Copy" />
            <button onClick={() => save(doc.filename, doc.content)} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink"><Download size={13} /> {doc.filename}</button>
          </div>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-6 py-4">
          {view === "preview" ? <Markdown source={doc.content} /> : <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-dim">{doc.content}</pre>}
        </div>
      </div>
      <p className="text-xs text-faint">Every doc starts with a comment saying it was generated. Review it, then commit it yourself: RepoMind never writes to your repo.</p>
    </div>
  );
}
