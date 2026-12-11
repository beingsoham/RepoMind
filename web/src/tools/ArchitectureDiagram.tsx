// Architecture Diagram: folders as cards grouped by top-level folder, imports as arrows.
// Layout by ELK (layered, orthogonal routing), drawn on a pan/zoom canvas.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Link } from "react-router";
import {
  Anchor, BookOpen, Boxes, Braces, Component, Database, FlaskConical, Folder, FolderTree, Home, Maximize, Minimize, Minus,
  Monitor, Package, Palette, PanelsTopLeft, Plus, Route, ScanSearch, Server, Settings2, Terminal, Wrench, X, type LucideIcon,
} from "lucide-react";
import type { ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading } from "../components/ui";
import { fileLink } from "./Overview";

interface Node { id: string; files: number; convention: string | null; keyFiles: string[]; layer: number; order: number }
interface Edge { from: string; to: string; n: number; back: boolean }
interface Data { nodes: Node[]; edges: Edge[]; mermaid: string; hiddenAreas: number }

interface Box { x: number; y: number; w: number; h: number }
interface Laid {
  nodes: Map<string, Box>;
  groups: { id: string; label: string; color: string; icon: LucideIcon; box: Box }[];
  edges: { e: Edge; pts: { x: number; y: number }[] }[];
  width: number; height: number;
}

const NODE_W = 224, NODE_H = 68;
const PALETTE = ["--color-c-blue", "--color-c-violet", "--color-c-green", "--color-c-amber", "--color-c-rose", "--color-c-cyan", "--color-c-orange", "--color-c-lime"];

const NODE_ICONS: [RegExp, LucideIcon][] = [
  [/test|spec|__tests__|e2e/, FlaskConical],
  [/component|widget|ui$/, Component],
  [/page|view|screen|app$|layout/, PanelsTopLeft],
  [/route|api|controller|handler|endpoint/, Route],
  [/model|schema|db|database|migration|prisma|entity|entities/, Database],
  [/hook/, Anchor],
  [/lib|util|helper|shared|common|core/, Package],
  [/script|bin|cli|cmd/, Terminal],
  [/config|setting|env/, Settings2],
  [/style|css|asset|public|static|theme/, Palette],
  [/type|interface|proto/, Braces],
  [/service|server|backend|worker/, Server],
  [/store|state|redux|context/, Boxes],
  [/doc/, BookOpen],
  [/tool|plugin|extension/, Wrench],
];
const GROUP_ICONS: [RegExp, LucideIcon][] = [
  [/server|backend|api|service/, Server],
  [/web|front|client|app|ui|site/, Monitor],
  [/package|lib|crate|module/, Boxes],
  [/test/, FlaskConical],
];
const pick = (list: [RegExp, LucideIcon][], text: string, fallback: LucideIcon) => list.find(([re]) => re.test(text))?.[1] ?? fallback;
const top = (id: string) => (id === "(root)" ? id : id.split("/")[0]);

function nodeIcon(n: Node): LucideIcon {
  if (n.id === "(root)") return Home;
  return pick(NODE_ICONS, `${n.convention ?? ""} ${n.id.split("/").pop()}`.toLowerCase(), Folder);
}

/** Rounded orthogonal path through ELK's bend points. */
function roundedPath(pts: { x: number; y: number }[], r = 10) {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1];
    const d1 = Math.min(r, Math.hypot(c.x - p.x, c.y - p.y) / 2), d2 = Math.min(r, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    const u1 = { x: Math.sign(c.x - p.x), y: Math.sign(c.y - p.y) }, u2 = { x: Math.sign(n.x - c.x), y: Math.sign(n.y - c.y) };
    d += ` L${c.x - u1.x * d1},${c.y - u1.y * d1} Q${c.x},${c.y} ${c.x + u2.x * d2},${c.y + u2.y * d2}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last.x},${last.y}`;
}

/** Midpoint of the longest segment: where the import-count pill goes. */
function labelPoint(pts: { x: number; y: number }[]) {
  let best = { x: pts[0].x, y: pts[0].y }, len = -1;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (l > len) { len = l; best = { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 }; }
  }
  return best;
}

// ELK doesn't pass spacing down into groups, so every level gets the same values.
const SPACING = {
  "elk.layered.spacing.nodeNodeBetweenLayers": "84",
  "elk.layered.spacing.edgeNodeBetweenLayers": "32",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "14",
  "elk.spacing.nodeNode": "36",
  "elk.spacing.edgeEdge": "16",
  "elk.spacing.edgeNode": "28",
};

type Elk = InstanceType<typeof import("elkjs/lib/elk.bundled.js").default>;

/** Lays out one connected part. Coordinates start at (0, 0). */
async function layoutPart(elk: Elk, data: Data, ids: Set<string>, colorFor: (g: string) => string): Promise<Laid> {
  const nodesIn = data.nodes.filter((n) => ids.has(n.id));
  const edgeIdx = data.edges.map((e, i) => [e, i] as const).filter(([e]) => ids.has(e.from) && ids.has(e.to));

  // Group by top-level folder; a group with a single folder of the same name stays a plain card.
  const byTop = new Map<string, Node[]>();
  for (const n of nodesIn) byTop.set(top(n.id), [...(byTop.get(top(n.id)) ?? []), n]);
  const grouped = [...byTop.entries()].filter(([g, list]) => g !== "(root)" && (list.length > 1 || list[0].id !== g));
  const groupOf = new Map<string, string>();
  for (const [g, list] of grouped) for (const n of list) groupOf.set(n.id, g);

  const leaf = (n: Node): ElkNode => ({ id: n.id, width: NODE_W, height: NODE_H });
  const res: ElkNode = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      ...SPACING,
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "elk.json.shapeCoords": "ROOT",
      "elk.json.edgeCoords": "ROOT",
    },
    children: [
      ...grouped.map(([g, list]) => ({
        id: `group:${g}`,
        layoutOptions: { ...SPACING, "elk.padding": "[top=60,left=28,bottom=28,right=28]" },
        children: list.map(leaf),
      })),
      ...nodesIn.filter((n) => !groupOf.has(n.id)).map(leaf),
    ],
    edges: edgeIdx.map(([e, i]): ElkExtendedEdge => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  });

  const nodes = new Map<string, Box>();
  const groups: Laid["groups"] = [];
  for (const c of res.children ?? []) {
    if (c.id.startsWith("group:")) {
      const g = c.id.slice(6);
      groups.push({ id: g, label: g, color: colorFor(g), icon: pick(GROUP_ICONS, g.toLowerCase(), FolderTree), box: { x: c.x!, y: c.y!, w: c.width!, h: c.height! } });
      for (const k of c.children ?? []) nodes.set(k.id, { x: k.x!, y: k.y!, w: k.width!, h: k.height! });
    } else nodes.set(c.id, { x: c.x!, y: c.y!, w: c.width!, h: c.height! });
  }
  // With hierarchy handling, ELK may store an edge on the group that contains it: collect them all.
  const allEdges: ElkExtendedEdge[] = [...(res.edges ?? []), ...(res.children ?? []).flatMap((c) => c.edges ?? [])];
  const edges = allEdges.flatMap((le) => {
    const e = data.edges[Number(le.id.slice(1))];
    const sec = le.sections?.[0];
    if (!e || !sec) return [];
    return [{ e, pts: [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] }];
  });
  return { nodes, groups, edges, width: res.width ?? 0, height: res.height ?? 0 };
}

/** Splits the folders into connected parts (a top-level group always stays in one part). */
function parts(data: Data): Set<string>[] {
  const parent = new Map(data.nodes.map((n) => [n.id, n.id]));
  const find = (x: string): string => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x)!)), parent.get(x)!));
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const e of data.edges) if (parent.has(e.from) && parent.has(e.to)) join(e.from, e.to);
  const firstOfTop = new Map<string, string>();
  for (const n of data.nodes) {
    const t = top(n.id);
    if (t === "(root)") continue;
    if (firstOfTop.has(t)) join(n.id, firstOfTop.get(t)!); else firstOfTop.set(t, n.id);
  }
  const out = new Map<string, Set<string>>();
  for (const n of data.nodes) { const r = find(n.id); if (!out.has(r)) out.set(r, new Set()); out.get(r)!.add(n.id); }
  return [...out.values()];
}

async function layoutGraph(data: Data): Promise<Laid> {
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const colors = new Map<string, string>();
  const colorFor = (g: string) => colors.get(g) ?? (colors.set(g, `var(${PALETTE[colors.size % PALETTE.length]})`), colors.get(g)!);

  const laidParts = (await Promise.all(parts(data).map((ids) => layoutPart(elk, data, ids, colorFor))))
    .sort((a, b) => b.width * b.height - a.width * a.height);

  // Shelf packing: biggest parts first, rows about as wide as a landscape screen.
  const GAP = 64, PAD = 40;
  const area = laidParts.reduce((s, p) => s + (p.width + GAP) * (p.height + GAP), 0);
  const rowWidth = Math.max(...laidParts.map((p) => p.width), Math.sqrt(area * 2.2));
  const out: Laid = { nodes: new Map(), groups: [], edges: [], width: 0, height: 0 };
  let x = PAD, y = PAD, rowH = 0;
  for (const p of laidParts) {
    if (x > PAD && x + p.width > PAD + rowWidth) { x = PAD; y += rowH + GAP; rowH = 0; }
    for (const [id, b] of p.nodes) out.nodes.set(id, { ...b, x: b.x + x, y: b.y + y });
    for (const g of p.groups) out.groups.push({ ...g, box: { ...g.box, x: g.box.x + x, y: g.box.y + y } });
    for (const e of p.edges) out.edges.push({ e: e.e, pts: e.pts.map((q) => ({ x: q.x + x, y: q.y + y })) });
    out.width = Math.max(out.width, x + p.width + PAD);
    out.height = Math.max(out.height, y + p.height + PAD);
    x += p.width + GAP; rowH = Math.max(rowH, p.height);
  }
  return out;
}

export function ArchitectureDiagram() {
  const { data, error, loading } = useApi<Data>("/tools/architecture");
  const [laid, setLaid] = useState<Laid | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [full, setFull] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  useEffect(() => {
    if (!data) return;
    let alive = true;
    layoutGraph(data).then((l) => alive && setLaid(l)).catch((e) => alive && setLayoutError(String(e?.message ?? e)));
    return () => { alive = false; };
  }, [data]);

  const fit = useCallback(() => {
    const el = canvas.current;
    if (!el || !laid) return;
    const { width: cw, height: ch } = el.getBoundingClientRect();
    const k = Math.min(1.15, (cw - 32) / laid.width, (ch - 32) / laid.height);
    setView({ k, x: (cw - laid.width * k) / 2, y: (ch - laid.height * k) / 2 });
  }, [laid]);
  useEffect(() => { fit(); }, [fit, full]);
  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === shell.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Wheel zooms around the cursor. Needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = ev.clientX - r.left, my = ev.clientY - r.top;
      setView((v) => {
        const k = Math.min(2.5, Math.max(0.2, v.k * Math.exp(-ev.deltaY * 0.0015)));
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [laid]);

  const zoomBy = (f: number) => {
    const r = canvas.current?.getBoundingClientRect();
    if (!r) return;
    const mx = r.width / 2, my = r.height / 2;
    setView((v) => { const k = Math.min(2.5, Math.max(0.2, v.k * f)); return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }; });
  };
  const onDown = (ev: RPointerEvent) => {
    if ((ev.target as HTMLElement).closest("[data-node]")) return;
    drag.current = { x: ev.clientX, y: ev.clientY, vx: view.x, vy: view.y };
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  };
  const onMove = (ev: RPointerEvent) => {
    const d = drag.current;
    if (d) setView((v) => ({ ...v, x: d.vx + ev.clientX - d.x, y: d.vy + ev.clientY - d.y }));
  };
  const onUp = (ev: RPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4) setSelected(null); // a click on empty canvas
  };

  const byId = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data]);
  const groupColor = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of laid?.groups ?? []) for (const n of data?.nodes ?? []) if (top(n.id) === g.id) m.set(n.id, g.color);
    return m;
  }, [laid, data]);

  if (loading) return <Loading label="Laying out the architecture…" />;
  if (error || layoutError) return <div className="p-6"><ErrorBox message={(error ?? layoutError)!} /></div>;
  if (!data) return null;

  const focus = hover ?? selected;
  const linked = (e: Edge) => !focus || e.from === focus || e.to === focus;
  const near = (id: string) => !focus || id === focus || data.edges.some((e) => (e.from === focus && e.to === id) || (e.to === focus && e.from === id));
  const maxN = Math.max(1, ...data.edges.map((e) => e.n));
  const sel = selected ? byId.get(selected) : undefined;
  const ctrl = "flex h-8 w-8 items-center justify-center rounded-lg text-dim hover:bg-raised hover:text-ink";

  return (
    <div className={full ? "" : "mx-auto max-w-[1500px] space-y-4 p-6"}>
      {!full && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight">Architecture diagram</h1>
            <p className="mt-1 text-dim">Folders grouped by where they live, arrows for imports (from the code that imports to the code it uses). Hover to trace, click for details, scroll to zoom, drag to move.</p>
          </div>
          <CopyButton text={data.mermaid} label="Copy as Mermaid" />
        </div>
      )}

      <div ref={shell} className={`relative overflow-hidden border border-line bg-bg ${full ? "h-screen" : "h-[calc(100vh-230px)] min-h-[520px] rounded-2xl"}`}>
        <div
          ref={canvas}
          className="absolute inset-0 cursor-grab touch-none select-none active:cursor-grabbing"
          style={{
            backgroundImage: "radial-gradient(color-mix(in oklab, var(--color-ink) 14%, transparent) 1px, transparent 1.2px)",
            backgroundSize: `${22 * view.k}px ${22 * view.k}px`,
            backgroundPosition: `${view.x}px ${view.y}px`,
          }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
        >
          {data.nodes.length === 0 ? <p className="p-6 text-sm text-dim">No source folders found.</p> : !laid ? <Loading label="Arranging boxes…" /> : (
            <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})`, width: laid.width, height: laid.height }}>
              {/* Groups */}
              {laid.groups.map((g) => (
                <div key={g.id} className="absolute rounded-[20px] border-[1.5px]"
                  style={{ left: g.box.x, top: g.box.y, width: g.box.w, height: g.box.h, borderColor: `color-mix(in oklab, ${g.color} 55%, transparent)`, background: `color-mix(in oklab, ${g.color} 7%, transparent)` }}>
                  <div className="absolute left-4 top-3.5 flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md" style={{ background: g.color, color: "#141519" }}><g.icon size={14} strokeWidth={2.4} /></span>
                    <span className="font-mono text-[13px] font-bold" style={{ color: g.color }}>{g.label}/</span>
                  </div>
                </div>
              ))}

              {/* Edges */}
              <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={laid.width} height={laid.height}>
                <defs>
                  {(["faint", "accent", "c-amber"] as const).map((c) => (
                    <marker key={c} id={`ad-arrow-${c}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M1,1 L9,5 L1,9 z" fill={`var(--color-${c})`} />
                    </marker>
                  ))}
                </defs>
                {laid.edges.map(({ e, pts }) => {
                  const on = !!focus && linked(e);
                  const color = on ? "accent" : e.back ? "c-amber" : "faint";
                  return (
                    <path key={`${e.from}>${e.to}`} d={roundedPath(pts)} fill="none" stroke={`var(--color-${color})`} opacity={focus ? (linked(e) ? 1 : 0.1) : 0.7}
                      strokeWidth={on ? 2 + 1.5 * (e.n / maxN) : 1.25 + 1.5 * (e.n / maxN)} strokeDasharray={e.back ? "6 5" : undefined} markerEnd={`url(#ad-arrow-${color})`} strokeLinejoin="round" />
                  );
                })}
              </svg>

              {/* Import-count pills */}
              {laid.edges.map(({ e, pts }) => {
                const p = labelPoint(pts);
                const on = !!focus && linked(e);
                return (
                  <div key={`l:${e.from}>${e.to}`} title={`${e.from} → ${e.to}: ${e.n} import${e.n > 1 ? "s" : ""}${e.back ? " (closes a cycle)" : ""}`}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border px-1.5 py-px font-mono text-[10px] font-bold ${on ? "border-accent bg-accent text-accent-ink" : "border-line bg-panel text-dim"}`}
                    style={{ left: p.x, top: p.y, opacity: linked(e) ? 1 : 0.15 }}>
                    {e.n}
                  </div>
                );
              })}

              {/* Nodes */}
              {data.nodes.map((n) => {
                const b = laid.nodes.get(n.id);
                if (!b) return null;
                const Icon = nodeIcon(n);
                const color = groupColor.get(n.id) ?? "var(--color-c-slate)";
                const g = top(n.id);
                const label = groupColor.has(n.id) && n.id !== g ? n.id.slice(g.length + 1) : n.id;
                const active = n.id === focus || n.id === selected;
                return (
                  <button key={n.id} data-node type="button"
                    onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => setSelected(n.id === selected ? null : n.id)}
                    className="absolute flex items-center gap-3 rounded-2xl border bg-panel px-3.5 text-left transition-[box-shadow,opacity,border-color]"
                    style={{
                      left: b.x, top: b.y, width: b.w, height: b.h, opacity: near(n.id) ? 1 : 0.3,
                      borderColor: active ? "var(--color-accent)" : "var(--color-line)",
                      boxShadow: active ? "0 0 0 3px color-mix(in oklab, var(--color-accent) 30%, transparent), 0 10px 30px rgb(0 0 0 / .25)" : "0 4px 16px rgb(0 0 0 / .14)",
                    }}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: color, color: "#141519", boxShadow: "inset 0 1px 0 rgb(255 255 255 / .45), inset 0 -1.5px 0 rgb(0 0 0 / .2)" }}>
                      <Icon size={20} strokeWidth={2.3} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[13px] font-bold text-ink">{label}</span>
                      <span className="block truncate text-[11px] text-dim">{n.files} {n.files === 1 ? "file" : "files"}{n.convention ? ` · ${n.convention}` : ""}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="absolute bottom-4 left-4 flex items-center gap-0.5 rounded-xl border border-line bg-panel/90 p-1 shadow-lg backdrop-blur">
          <button className={ctrl} onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out"><Minus size={16} /></button>
          <span className="w-12 text-center font-mono text-[11px] text-dim">{Math.round(view.k * 100)}%</span>
          <button className={ctrl} onClick={() => zoomBy(1.2)} aria-label="Zoom in"><Plus size={16} /></button>
          <span className="mx-1 h-5 w-px bg-line" />
          <button className={ctrl} onClick={fit} aria-label="Fit to screen" title="Fit to screen"><ScanSearch size={16} /></button>
          <button className={ctrl} onClick={() => (full ? document.exitFullscreen() : shell.current?.requestFullscreen())} aria-label={full ? "Exit fullscreen" : "Fullscreen"} title={full ? "Exit fullscreen" : "Fullscreen"}>
            {full ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>

        {/* Legend */}
        <div className="absolute bottom-4 right-4 hidden items-center gap-4 rounded-xl border border-line bg-panel/90 px-3 py-2 text-[11px] text-dim shadow-lg backdrop-blur md:flex">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-faint" /> imports (number = count)</span>
          <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-c-amber" /> closes a cycle</span>
          {data.hiddenAreas > 0 && <span>{data.hiddenAreas} small folders hidden</span>}
        </div>

        {/* Details drawer */}
        {sel && (
          <div className="absolute right-4 top-4 w-80 max-w-[calc(100%-2rem)] rounded-2xl border border-line bg-panel/95 shadow-2xl backdrop-blur">
            <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-mono text-sm font-bold">{sel.id}</div>
                <div className="text-xs text-dim">{sel.files} source files{sel.convention && ` · ${sel.convention}`}</div>
              </div>
              <button onClick={() => setSelected(null)} className="text-faint hover:text-ink" aria-label="Close details"><X size={16} /></button>
            </div>
            <div className="max-h-[50vh] space-y-3 overflow-auto p-4 text-sm">
              {sel.keyFiles.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-semibold text-faint">Key files</div>
                  {sel.keyFiles.map((f) => <Link key={f} to={fileLink(f)} className="block truncate font-mono text-xs hover:text-accent">{f}</Link>)}
                </div>
              )}
              {([["Uses", data.edges.filter((e) => e.from === sel.id).map((e) => [e.to, e.n] as const)], ["Used by", data.edges.filter((e) => e.to === sel.id).map((e) => [e.from, e.n] as const)]] as const).map(([label, list]) =>
                list.length > 0 && (
                  <div key={label}>
                    <div className="mb-1 text-xs font-semibold text-faint">{label}</div>
                    {list.map(([id, n]) => (
                      <button key={id} onClick={() => setSelected(id)} className="flex w-full justify-between gap-2 font-mono text-xs hover:text-accent">
                        <span className="truncate">{id}</span><span className="text-faint">{n}</span>
                      </button>
                    ))}
                  </div>
                ))}
              {sel.keyFiles[0] && <Link to={`/tools/dependency-graph?file=${encodeURIComponent(sel.keyFiles[0])}`} className="inline-block text-xs text-accent hover:underline">Open in Dependency Graph →</Link>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
