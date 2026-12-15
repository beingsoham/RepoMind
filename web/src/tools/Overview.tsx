import { Link } from "react-router";
import { RefreshCw } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { useRepo } from "../lib/repo";
import { Badge, ErrorBox, Loading, Panel, Stat } from "../components/ui";

interface Data {
  languages: { language: string; files: number; lines: number; bytes: number; kind: "code" | "data" }[];
  totalLines: number;
  largestFiles: { path: string; lines: number }[];
  technologies: { name: string; category: string; evidence: string; version?: string }[];
  manifests: string[];
}

const PALETTE = ["var(--color-c-blue)", "var(--color-c-green)", "var(--color-c-amber)", "var(--color-c-violet)", "var(--color-c-rose)", "var(--color-c-cyan)", "var(--color-c-orange)", "var(--color-c-lime)"];

export const fileLink = (path: string, line?: number) =>
  `/tools/file-explorer?path=${encodeURIComponent(path)}${line ? `&line=${line}` : ""}`;

export function Overview() {
  const { repo, open } = useRepo();
  const { data, error, loading } = useApi<Data>("/tools/overview");
  if (loading) return <Loading label="Counting lines and reading manifests…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data || !repo) return null;

  const code = data.languages.filter((l) => l.kind === "code");
  const codeLines = code.reduce((s, l) => s + l.lines, 0);
  const top = code.slice(0, 7);
  const other = codeLines - top.reduce((s, l) => s + l.lines, 0);

  const byCat = new Map<string, Data["technologies"]>();
  for (const t of data.technologies) byCat.set(t.category, [...(byCat.get(t.category) ?? []), t]);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{repo.name}</h1>
          <p className="mt-1 font-mono text-xs text-faint">{repo.root}</p>
        </div>
        <button onClick={() => open(repo.source ?? repo.root)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink">
          <RefreshCw size={14} /> Rescan
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Files" value={fmt(repo.fileCount)} hint={repo.isGit ? "tracked + untracked, .gitignore respected" : "not a git repo"} />
        <Stat label="Lines of code" value={fmt(codeLines)} hint={`${fmt(data.totalLines)} incl. docs & config`} />
        <Stat label="Languages" value={code.length} hint={code[0] ? `mostly ${code[0].language}` : undefined} />
        <Stat label="Technologies" value={data.technologies.length} hint={`from ${data.manifests.length} manifest(s)`} />
      </div>

      {codeLines > 0 && (
        <Panel title="Languages">
          <div className="p-4">
            <div className="flex h-3 overflow-hidden rounded-full bg-raised">
              {top.map((l, i) => (
                <div key={l.language} title={`${l.language}: ${fmt(l.lines)} lines`} style={{ width: `${(l.lines / codeLines) * 100}%`, background: PALETTE[i % PALETTE.length] }} />
              ))}
              {other > 0 && <div style={{ width: `${(other / codeLines) * 100}%` }} className="bg-faint" />}
            </div>
            <table className="mt-4 w-full text-sm">
              <thead className="text-left text-xs text-faint">
                <tr><th className="pb-2 font-medium">Language</th><th className="pb-2 text-right font-medium">Files</th><th className="pb-2 text-right font-medium">Lines</th><th className="pb-2 text-right font-medium">Share</th></tr>
              </thead>
              <tbody>
                {code.map((l, i) => (
                  <tr key={l.language} className="border-t border-line">
                    <td className="py-1.5"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: i < top.length ? PALETTE[i % PALETTE.length] : "var(--color-faint)" }} />{l.language}</td>
                    <td className="py-1.5 text-right font-mono text-dim">{fmt(l.files)}</td>
                    <td className="py-1.5 text-right font-mono">{fmt(l.lines)}</td>
                    <td className="py-1.5 text-right font-mono text-dim">{((l.lines / codeLines) * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel title="Tech stack" right={<span className="text-xs text-faint">click a source to see the evidence</span>}>
          {data.technologies.length === 0 ? (
            <p className="p-4 text-sm text-dim">No known manifests found.</p>
          ) : (
            <div className="divide-y divide-line">
              {[...byCat.entries()].map(([cat, list]) => (
                <div key={cat} className="flex gap-4 px-4 py-2.5">
                  <div className="w-24 shrink-0 pt-0.5 text-xs text-faint">{cat}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((t) => (
                      <Link key={t.name} to={fileLink(t.evidence)} title={`Evidence: ${t.evidence}`} className="rounded-md border border-line bg-raised px-2 py-0.5 text-sm hover:border-accent">
                        {t.name} {t.version && <span className="font-mono text-[11px] text-faint">{t.version}</span>}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Largest source files">
          <ul className="divide-y divide-line">
            {data.largestFiles.map((f) => (
              <li key={f.path}>
                <Link to={fileLink(f.path)} className="flex items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-raised">
                  <span className="truncate font-mono text-xs">{f.path}</span>
                  <Badge>{fmt(f.lines)} lines</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
