import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowDownLeft, ArrowUpRight, RefreshCw, Search } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { Badge, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Node { id: string; lang: string; imports: number; importedBy: number }
interface Graph {
  nodes: Node[];
  external: { name: string; count: number }[];
  unresolved: { file: string; line: number; spec: string }[];
  cycles: string[][];
  stats: { files: number; edges: number; external: number; cycles: number; unresolved: number };
}
interface FileInfo {
  file: string;
  imports: { id: string; line: number }[];
  importedBy: { id: string; line: number }[];
  dependents: { id: string; depth: number }[];
  inCycle: string[] | null;
}

function FileRow({ id, line, selectable, onSelect }: { id: string; line?: number; selectable?: boolean; onSelect?: (id: string) => void }) {
  return (
    <li className="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-raised">
      {selectable ? (
        <button onClick={() => onSelect?.(id)} className="truncate text-left font-mono text-xs hover:text-accent">{id}</button>
      ) : (
        <span className="truncate font-mono text-xs">{id}</span>
      )}
      {!id.endsWith("/") && (
        <Link to={fileLink(id, line)} className="shrink-0 text-[11px] text-faint hover:text-accent">{line ? `line ${line}` : "open"}</Link>
      )}
    </li>
  );
}

function Inspector({ file, onSelect }: { file: string; onSelect: (id: string) => void }) {
  const { data, error, loading } = useApi<FileInfo>(`/tools/graph/file?path=${encodeURIComponent(file)}`);
  if (loading) return <Loading label="Tracing imports…" />;
  if (error) return <div className="p-4"><ErrorBox message={error} /></div>;
  if (!data) return null;
  const transitive = data.dependents.filter((d) => d.depth > 1).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={fileLink(file)} className="font-mono text-sm font-semibold hover:text-accent">{file}</Link>
        {data.inCycle && <Badge tone="warn">in a cycle of {data.inCycle.length}</Badge>}
        <Link to={`/tools/blast-radius?file=${encodeURIComponent(file)}`} className="ml-auto text-xs text-accent hover:underline">Blast radius & tests →</Link>
      </div>
      <p className="text-sm text-dim">
        Changing this file can affect <b className="text-ink">{data.dependents.length}</b> file{data.dependents.length === 1 ? "" : "s"}
        {" "}({data.importedBy.length} direct, {transitive} indirect).
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={<span className="flex items-center gap-1.5"><ArrowUpRight size={14} /> Imports ({data.imports.length})</span>}>
          <ul className="max-h-72 overflow-y-auto py-1">
            {data.imports.length === 0 && <li className="px-4 py-2 text-sm text-faint">No local imports.</li>}
            {data.imports.map((d) => <FileRow key={d.id} id={d.id} line={d.line} selectable onSelect={onSelect} />)}
          </ul>
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><ArrowDownLeft size={14} /> Imported by ({data.importedBy.length})</span>}>
          <ul className="max-h-72 overflow-y-auto py-1">
            {data.importedBy.length === 0 && <li className="px-4 py-2 text-sm text-faint">Nothing imports this file. Possibly an entry point, or dead code.</li>}
            {data.importedBy.map((d) => <FileRow key={d.id} id={d.id} selectable onSelect={onSelect} />)}
          </ul>
        </Panel>
      </div>
      {transitive > 0 && (
        <Panel title={`Indirectly affected (${transitive})`}>
          <ul className="max-h-60 overflow-y-auto py-1">
            {data.dependents.filter((d) => d.depth > 1).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-raised">
                <button onClick={() => onSelect(d.id)} className="truncate text-left font-mono text-xs hover:text-accent">{d.id}</button>
                <span className="shrink-0 text-[11px] text-faint">{d.depth} hops</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export function DependencyGraph() {
  const { data, error, loading, reload } = useApi<Graph>("/tools/graph");
  const [params, setParams] = useSearchParams();
  const selected = params.get("file");
  const [filter, setFilter] = useState("");
  const select = (id: string) => { setParams({ file: id }); window.scrollTo?.({ top: 0 }); };

  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? (data?.nodes ?? []).filter((n) => n.id.toLowerCase().includes(q)).slice(0, 12) : [];
  }, [filter, data]);

  if (loading) return <Loading label="Parsing imports across the repo…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const hubs = data.nodes.filter((n) => n.importedBy > 0).slice(0, 12);
  const maxIn = hubs[0]?.importedBy ?? 1;
  const isolated = data.nodes.filter((n) => n.imports === 0 && n.importedBy === 0).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Dependency graph</h1>
          <p className="mt-1 text-dim">Who imports whom, parsed from the code. JS/TS, Python, Go and Rust.</p>
        </div>
        <button onClick={reload} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink">
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Source files" value={fmt(data.stats.files)} hint={`${isolated} not connected`} />
        <Stat label="Internal imports" value={fmt(data.stats.edges)} />
        <Stat label="External packages" value={fmt(data.stats.external)} />
        <Stat label="Cycles" value={data.stats.cycles} hint={data.stats.cycles ? "files importing each other" : "none, nice"} />
        <Stat label="Unresolved" value={data.stats.unresolved} hint="imports pointing nowhere" />
      </div>

      {/* File inspector */}
      <Panel title="Inspect a file">
        <div className="space-y-4 p-4">
          <div className="relative">
            <label className="flex items-center gap-2 rounded-lg border border-line bg-bg px-3 focus-within:border-accent">
              <Search size={15} className="text-dim" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Type a file name…" className="h-10 flex-1 bg-transparent font-mono text-sm outline-none" />
            </label>
            {matches.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
                {matches.map((n) => (
                  <li key={n.id}>
                    <button onClick={() => { select(n.id); setFilter(""); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left font-mono text-xs hover:bg-raised">
                      {n.id} <span className="text-faint">← {n.importedBy}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {selected ? <Inspector key={selected} file={selected} onSelect={select} /> : <p className="text-sm text-dim">Pick a file, or click one of the most-imported files below.</p>}
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Most depended-on files" right={<span className="text-xs text-faint">changes here ripple furthest</span>}>
          <ul className="py-1">
            {hubs.map((n) => (
              <li key={n.id}>
                <button onClick={() => select(n.id)} className="block w-full px-4 py-1.5 text-left hover:bg-raised">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate font-mono text-xs">{n.id}</span>
                    <span className="shrink-0 text-xs text-dim">{n.importedBy}</span>
                  </div>
                  <div className="mt-1 h-1 rounded-full bg-raised">
                    <div className="h-1 rounded-full bg-c-violet" style={{ width: `${(n.importedBy / maxIn) * 100}%` }} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={`Cycles (${data.cycles.length})`}>
          {data.cycles.length === 0 ? (
            <p className="p-4 text-sm text-dim">No circular imports found.</p>
          ) : (
            <ul className="divide-y divide-line">
              {data.cycles.slice(0, 20).map((c, i) => (
                <li key={i} className="px-4 py-2.5">
                  <div className="mb-1 text-xs text-faint">{c.length} files</div>
                  <div className="flex flex-wrap gap-1">
                    {c.map((f) => (
                      <button key={f} onClick={() => select(f)} className="rounded border border-c-amber/40 bg-c-amber/10 px-1.5 py-0.5 font-mono text-[11px] text-c-amber hover:border-c-amber">{f}</button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="External packages">
          <div className="flex flex-wrap gap-1.5 p-4">
            {data.external.length === 0 && <span className="text-sm text-dim">None.</span>}
            {data.external.slice(0, 60).map((e) => (
              <span key={e.name} className="rounded-md border border-line bg-raised px-2 py-0.5 font-mono text-xs">
                {e.name} <span className="text-faint">{e.count}</span>
              </span>
            ))}
          </div>
        </Panel>

        <Panel title={`Unresolved imports (${data.unresolved.length})`}>
          {data.unresolved.length === 0 ? (
            <p className="p-4 text-sm text-dim">Every local import points at a real file.</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto py-1">
              {data.unresolved.slice(0, 100).map((u, i) => (
                <li key={i} className="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-raised">
                  <code className="truncate font-mono text-xs text-c-rose">{u.spec}</code>
                  <Link to={fileLink(u.file, u.line)} className="shrink-0 font-mono text-[11px] text-faint hover:text-accent">{u.file}:{u.line}</Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
