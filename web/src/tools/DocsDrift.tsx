import { Link } from "react-router";
import { FileWarning, ShieldCheck } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

type Kind = "script" | "make-target" | "env-var" | "file" | "route";
interface Drift { doc: string; line: number; kind: Kind; mention: string; detail: string }
interface Data { docs: string[]; drift: Drift[]; counts: Record<Kind, number>; undocumentedVars: { name: string; file: string; line: number }[] }

const LABEL: Record<Kind, string> = { script: "npm script", "make-target": "make target", "env-var": "env variable", file: "file / link", route: "API route" };

export function DocsDrift() {
  const { data, error, loading } = useApi<Data>("/tools/docs-drift");
  if (loading) return <Loading label="Checking the docs against the code…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const byDoc = new Map<string, Drift[]>();
  for (const d of data.drift) byDoc.set(d.doc, [...(byDoc.get(d.doc) ?? []), d]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Docs drift check</h1>
        <p className="mt-1 text-dim">Places where the docs mention scripts, make targets, variables, files or API routes that the code no longer has.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Docs checked" value={data.docs.length} hint={data.docs.slice(0, 3).join(", ") || "no Markdown docs found"} />
        <Stat label="Out-of-date mentions" value={data.drift.length} hint={(Object.keys(LABEL) as Kind[]).filter((k) => data.counts[k]).map((k) => `${data.counts[k]} ${LABEL[k]}`).join(", ") || "none"} />
        <Stat label="Undocumented variables" value={data.undocumentedVars.length} hint="read by the code, not in any doc" />
      </div>

      {data.drift.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-c-green/40 bg-c-green/10 p-5 text-sm">
          <ShieldCheck size={20} className="text-c-green" /> Everything the docs mention still exists in the code.
        </div>
      ) : (
        [...byDoc.entries()].map(([doc, list]) => (
          <Panel key={doc} title={<span className="flex items-center gap-1.5"><FileWarning size={14} className="text-c-amber" /><span className="font-mono">{doc}</span></span>} right={<span className="text-xs text-faint">{list.length}</span>}>
            <ul className="divide-y divide-line">
              {list.map((d, i) => (
                <li key={i} className="flex items-start gap-3 px-4 py-2">
                  <Link to={fileLink(d.doc, d.line)} className="w-12 shrink-0 pt-0.5 text-right font-mono text-[11px] text-faint hover:text-accent">:{d.line}</Link>
                  <div className="min-w-0 flex-1">
                    <code className="font-mono text-sm">{d.mention}</code>
                    <div className="text-xs text-dim">{d.detail}</div>
                  </div>
                  <Badge tone="warn">{LABEL[d.kind]}</Badge>
                </li>
              ))}
            </ul>
          </Panel>
        ))
      )}

      {data.undocumentedVars.length > 0 && (
        <Panel title="Variables the code reads that no doc mentions">
          <div className="flex flex-wrap gap-1.5 p-4">
            {data.undocumentedVars.map((v) => (
              <Link key={v.name} to={fileLink(v.file, v.line)} title={`${v.file}:${v.line}`} className="rounded-md border border-line bg-raised px-2 py-0.5 font-mono text-xs hover:border-accent">{v.name}</Link>
            ))}
          </div>
        </Panel>
      )}
      <p className="text-xs text-faint">Checked docs: README, CONTRIBUTING, SETUP and other guides, plus anything under docs/. Paths outside the repo (build output, downloads) and other services' APIs are ignored.</p>
    </div>
  );
}
