import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

interface Node { id: string; files: number; convention: string | null; keyFiles: string[]; layer: number; order: number }
interface Edge { from: string; to: string; n: number; back: boolean }
interface Data { nodes: Node[]; edges: Edge[]; mermaid: string; hiddenAreas: number }

const W = 184, H = 54, COL = 250, ROW = 76, PAD = 28;

export function ArchitectureDiagram() {
  const { data, error, loading } = useApi<Data>("/tools/architecture");
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const pos = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, { x: PAD + n.layer * COL, y: PAD + n.order * ROW }])), [data]);
  if (loading) return <Loading label="Laying out the architecture…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const width = PAD * 2 + (Math.max(0, ...data.nodes.map((n) => n.layer)) * COL) + W;
  const height = PAD * 2 + (Math.max(0, ...data.nodes.map((n) => n.order)) * ROW) + H + 30;
  const focus = hover ?? selected;
  const linked = (e: Edge) => !focus || e.from === focus || e.to === focus;
  const maxN = Math.max(1, ...data.edges.map((e) => e.n));
  const sel = data.nodes.find((n) => n.id === selected);

  const path = (e: Edge) => {
    const a = pos.get(e.from)!, b = pos.get(e.to)!;
    if (b.x > a.x) { // forward: right side of "from" to left side of "to"
      const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, dx = (x2 - x1) / 2;
      return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
    }
    // backward or same layer: loop under the boxes
    const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y + H, dip = Math.max(y1, y2) + 34;
    return `M${x1},${y1} C${x1},${dip} ${x2},${dip} ${x2},${y2}`;
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Architecture diagram</h1>
          <p className="mt-1 text-dim">Folders as boxes, imports as arrows. Code on the left depends on code to its right. Hover a box to trace it, click for details.</p>
        </div>
        <CopyButton text={data.mermaid} label="Copy as Mermaid" />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="overflow-auto rounded-xl border border-line bg-panel">
          {data.nodes.length === 0 ? <p className="p-6 text-sm text-dim">No source folders found.</p> : (
            <svg width={width} height={height} role="img" aria-label="Folder dependency diagram" className="block">
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="var(--color-faint)" />
                </marker>
                <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="var(--color-accent)" />
                </marker>
              </defs>
              {data.edges.map((e) => {
                const on = focus && linked(e);
                return (
                  <g key={`${e.from}>${e.to}`} opacity={linked(e) ? 1 : 0.12}>
                    <path d={path(e)} fill="none" stroke={on ? "var(--color-accent)" : e.back ? "var(--color-c-amber)" : "var(--color-faint)"}
                      strokeWidth={1 + 3 * (e.n / maxN)} strokeDasharray={e.back ? "5 4" : undefined} markerEnd={`url(#${on ? "arrow-hi" : "arrow"})`} />
                    <title>{`${e.from} → ${e.to}: ${e.n} import${e.n > 1 ? "s" : ""}${e.back ? " (part of a cycle)" : ""}`}</title>
                  </g>
                );
              })}
              {data.nodes.map((n) => {
                const p = pos.get(n.id)!;
                const active = n.id === focus;
                const dim = focus && !active && !data.edges.some((e) => linked(e) && (e.from === n.id || e.to === n.id));
                return (
                  <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.3 : 1} className="cursor-pointer"
                    onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => setSelected(n.id === selected ? null : n.id)}>
                    <rect width={W} height={H} rx={10} fill={active ? "color-mix(in oklab, var(--color-accent) 16%, var(--color-raised))" : "var(--color-raised)"}
                      stroke={active || n.id === selected ? "var(--color-accent)" : "var(--color-line)"} strokeWidth={n.id === selected ? 2 : 1} />
                    <text x={12} y={22} fill="var(--color-ink)" fontSize={13} fontWeight={600} fontFamily="var(--font-mono)">
                      {n.id.length > 22 ? "…" + n.id.slice(-21) : n.id}
                    </text>
                    <text x={12} y={40} fill="var(--color-dim)" fontSize={11}>
                      {n.files} {n.files === 1 ? "file" : "files"}{n.convention ? ` · ${n.convention}` : ""}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        <div className="space-y-4">
          <Panel title={sel ? <span className="font-mono">{sel.id}</span> : "Details"}>
            {!sel ? <p className="p-4 text-sm text-dim">Click a box to see its key files and what it uses.</p> : (
              <div className="space-y-3 p-4 text-sm">
                <div className="text-dim">{sel.files} source files{sel.convention && ` · conventional name for ${sel.convention}`}</div>
                {sel.keyFiles.length > 0 && (
                  <div>
                    <div className="mb-1 text-xs font-semibold text-faint">Key files</div>
                    {sel.keyFiles.map((f) => <Link key={f} to={`/tools/dependency-graph?file=${encodeURIComponent(f)}`} className="block truncate font-mono text-xs hover:text-accent">{f}</Link>)}
                  </div>
                )}
                {[["Uses", data.edges.filter((e) => e.from === sel.id).map((e) => [e.to, e.n] as const)], ["Used by", data.edges.filter((e) => e.to === sel.id).map((e) => [e.from, e.n] as const)]].map(([label, list]) => (
                  (list as readonly (readonly [string, number])[]).length > 0 && (
                    <div key={label as string}>
                      <div className="mb-1 text-xs font-semibold text-faint">{label as string}</div>
                      {(list as readonly (readonly [string, number])[]).map(([id, n]) => (
                        <button key={id} onClick={() => setSelected(id)} className="flex w-full justify-between font-mono text-xs hover:text-accent"><span className="truncate">{id}</span><span className="text-faint">{n}</span></button>
                      ))}
                    </div>
                  )
                ))}
                {sel.keyFiles[0] && <Link to={fileLink(sel.keyFiles[0])} className="inline-block text-xs text-accent hover:underline">Open the main file →</Link>}
              </div>
            )}
          </Panel>
          <Panel title="Legend">
            <ul className="space-y-1.5 p-4 text-xs text-dim">
              <li>Arrow thickness = number of imports.</li>
              <li><span className="text-c-amber">Dashed amber</span> = this import closes a cycle between folders.</li>
              <li>Areas come from your folders; a big folder is split into its sub-folders.</li>
              {data.hiddenAreas > 0 && <li>{data.hiddenAreas} smaller folders are hidden.</li>}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
