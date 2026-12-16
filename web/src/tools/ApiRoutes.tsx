// API Routes: a route map (path tree with method chips), a card view, and a details panel with a curl command.
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ChevronDown, ChevronRight, FileCode2, Info, LayoutList, Network, Search, TriangleAlert, X } from "lucide-react";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

interface Route { method: string; path: string; file: string; line: number; handler: string | null; framework: string }
interface Data {
  routes: Route[];
  frameworks: { name: string; count: number }[];
  duplicates: { method: string; path: string; locations: { file: string; line: number }[] }[];
}

const METHOD_ORDER = ["GET", "POST", "PUT", "PATCH", "DELETE", "WS", "ANY"];
const METHOD_COLOR: Record<string, string> = {
  GET: "var(--color-c-green)", POST: "var(--color-c-blue)", PUT: "var(--color-c-amber)", PATCH: "var(--color-c-orange)",
  DELETE: "var(--color-c-rose)", ANY: "var(--color-c-slate)", WS: "var(--color-c-violet)",
};
const colorOf = (m: string) => METHOD_COLOR[m] ?? "var(--color-c-cyan)";
const byMethod = (a: string, b: string) => (METHOD_ORDER.indexOf(a) + 1 || 99) - (METHOD_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b);
const key = (r: Route) => `${r.method} ${r.path} ${r.file}:${r.line}`;
const PARAM = /(:[\w]+\??|\{[^}]+\}|<[^>]+>|\[[^\]]+\]|\*\w*)/g;
const isParam = (s: string) => /^(:|\{|<|\[|\*)/.test(s);

/** Solid method chip, like the icon tiles. */
export function Method({ m, size = "sm", onClick, active }: { m: string; size?: "sm" | "lg"; onClick?: () => void; active?: boolean }) {
  const cls = `inline-flex shrink-0 items-center justify-center rounded-md font-mono font-extrabold tracking-wide ${size === "lg" ? "h-8 px-3 text-sm" : "h-[22px] min-w-[52px] px-1.5 text-[10.5px]"}`;
  const style = {
    background: colorOf(m), color: "#141519",
    boxShadow: `inset 0 1px 0 rgb(255 255 255 / .4), inset 0 -1px 0 rgb(0 0 0 / .2)${active ? ", 0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-accent)" : ""}`,
  };
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} transition hover:-translate-y-px`} style={style}>{m}</button>
    : <span className={cls} style={style}>{m}</span>;
}

/** Path with :id / {id} / <id> / [id] / * shown as amber chips. */
export function PathText({ p, className = "" }: { p: string; className?: string }) {
  return (
    <span className={`font-mono ${className}`}>
      {p.split(PARAM).filter(Boolean).map((part, i) => isParam(part)
        ? <span key={i} className="mx-px rounded bg-c-amber/15 px-1 text-c-amber">{part}</span>
        : <span key={i}>{part}</span>)}
    </span>
  );
}

// ---- Route tree ----
interface TreeNode { seg: string; full: string; children: Map<string, TreeNode>; routes: Route[]; total: number }

function buildTree(routes: Route[]): TreeNode {
  const root: TreeNode = { seg: "/", full: "/", children: new Map(), routes: [], total: 0 };
  for (const r of routes) {
    let node = root;
    for (const seg of r.path.split("/").filter(Boolean)) {
      if (!node.children.has(seg)) node.children.set(seg, { seg, full: `${node.full === "/" ? "" : node.full}/${seg}`, children: new Map(), routes: [], total: 0 });
      node = node.children.get(seg)!;
    }
    node.routes.push(r);
  }
  // Merge chains like /api → /tools into one "api/tools" step, and count routes below each node.
  const squash = (n: TreeNode): TreeNode => {
    for (const [k, c] of n.children) n.children.set(k, squash(c));
    if (n !== root && n.routes.length === 0 && n.children.size === 1) {
      const only = [...n.children.values()][0];
      return { ...only, seg: `${n.seg}/${only.seg}` };
    }
    return n;
  };
  const count = (n: TreeNode): number => (n.total = n.routes.length + [...n.children.values()].reduce((s, c) => s + count(c), 0));
  const out = squash(root);
  count(out);
  return out;
}

function TreeRow({ node, depth, selected, onSelect, open, toggle, forceOpen }: {
  node: TreeNode; depth: number; selected: string | null; onSelect: (r: Route) => void;
  open: Set<string>; toggle: (id: string) => void; forceOpen: boolean;
}) {
  const kids = [...node.children.values()].sort((a, b) => a.seg.localeCompare(b.seg));
  const isOpen = forceOpen || depth < 1 || open.has(node.full);
  const methods = [...node.routes].sort((a, b) => byMethod(a.method, b.method));
  return (
    <li className="relative">
      {depth > 0 && <span className="absolute -left-[13px] top-[17px] h-px w-3 bg-line" aria-hidden />}
      <div className="group flex min-h-[34px] items-center gap-2 rounded-lg pr-2 hover:bg-raised">
        {kids.length > 0 ? (
          <button onClick={() => toggle(node.full)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint hover:text-ink" aria-label={isOpen ? "Collapse" : "Expand"}>
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : <span className="w-6 shrink-0" />}
        <PathText p={depth === 0 ? "/" : `/${node.seg}`} className={`text-[13px] ${node.routes.length ? "font-bold text-ink" : "text-dim"}`} />
        <span className="flex flex-wrap gap-1">
          {methods.map((r) => <Method key={key(r)} m={r.method} active={selected === key(r)} onClick={() => onSelect(r)} />)}
        </span>
        {kids.length > 0 && !isOpen && <span className="ml-auto rounded-full border border-line px-2 font-mono text-[10px] text-faint">{node.total}</span>}
      </div>
      {kids.length > 0 && isOpen && (
        <ul className="relative ml-[11px] border-l border-line pl-3">
          {kids.map((c) => <TreeRow key={c.full} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} open={open} toggle={toggle} forceOpen={forceOpen} />)}
        </ul>
      )}
    </li>
  );
}

// ---- Details ----
function params(path: string) {
  // ":id", "{id}", "<int:id>", "[...slug]", "{*splat}" → "id", "id", "id", "slug", "splat"
  return (path.match(PARAM) ?? []).map((p) => p.replace(/^[:{<[*]+/, "").replace(/^\.\.\./, "").replace(/[}\]>?]+$/, "").replace(/^\w+:/, "") || "wildcard");
}
function curlFor(r: Route) {
  const url = `"$BASE${r.path.replace(PARAM, (p) => `{${params(p)[0]}}`)}"`;
  if (r.method === "GET" || r.method === "ANY") return `curl ${url}`;
  if (r.method === "WS") return `websocat ${url.replace("$BASE", "$WS_BASE")}`;
  const body = r.method === "DELETE" ? "" : ` \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`;
  return `curl -X ${r.method} ${url}${body}`;
}

function Detail({ r, onClose, siblings, onSelect }: { r: Route; onClose: () => void; siblings: Route[]; onSelect: (r: Route) => void }) {
  const ps = params(r.path);
  const row = (label: string, value: ReactNode) => (
    <div className="grid grid-cols-[84px_1fr] gap-2 py-1.5 text-xs"><span className="text-faint">{label}</span><span className="min-w-0 break-words">{value}</span></div>
  );
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-[0_10px_40px_rgb(0_0_0/.18)]">
      <div className="h-1.5" style={{ background: colorOf(r.method) }} />
      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-2">
          <Method m={r.method} size="lg" />
          <button onClick={onClose} className="text-faint hover:text-ink" aria-label="Close details"><X size={16} /></button>
        </div>
        <PathText p={r.path} className="block break-all text-base font-bold" />
        <div className="divide-y divide-line border-y border-line">
          {row("Handler", <span className="font-mono">{r.handler ?? "—"}</span>)}
          {row("Defined in", <Link to={fileLink(r.file, r.line)} className="inline-flex items-center gap-1 font-mono text-accent hover:underline"><FileCode2 size={12} /> {r.file}:{r.line}</Link>)}
          {row("Framework", r.framework)}
          {row("Path params", ps.length ? <span className="flex flex-wrap gap-1">{ps.map((p) => <span key={p} className="rounded bg-c-amber/15 px-1.5 font-mono text-c-amber">{p}</span>)}</span> : <span className="text-dim">none</span>)}
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs"><span className="font-semibold text-faint">Try it</span><CopyButton text={curlFor(r)} /></div>
          <pre className="overflow-x-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink">{curlFor(r)}</pre>
          <p className="mt-1 text-[11px] text-faint">Set <code className="font-mono">BASE</code> to your server, e.g. <code className="font-mono">BASE=http://localhost:3000</code>.</p>
        </div>
        {siblings.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-semibold text-faint">Same path, other methods</div>
            <div className="flex flex-wrap gap-1">{siblings.map((s) => <Method key={key(s)} m={s.method} onClick={() => onSelect(s)} />)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ApiRoutes() {
  const { data, error, loading } = useApi<Data>("/tools/routes");
  const [q, setQ] = useState("");
  const [methods, setMethods] = useState<Set<string>>(new Set());
  const [view, setView] = useState<"map" | "cards">("map");
  const [openState, setOpen] = useState<Set<string> | null>(null);
  const [selected, setSelected] = useState<Route | null>(null);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of data?.routes ?? []) m.set(r.method, (m.get(r.method) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => byMethod(a[0], b[0]));
  }, [data]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.routes ?? []).filter((r) =>
      (!methods.size || methods.has(r.method)) &&
      (!needle || `${r.method} ${r.path} ${r.handler ?? ""} ${r.file}`.toLowerCase().includes(needle)));
  }, [data, q, methods]);
  const tree = useMemo(() => buildTree(filtered), [filtered]);
  // Small APIs start fully open; big ones start with the top levels only.
  const fullTree = useMemo(() => buildTree(data?.routes ?? []), [data]);
  const open = openState ?? new Set((data?.routes.length ?? 0) <= 80 ? allPaths(fullTree) : []);
  const files = useMemo(() => new Set((data?.routes ?? []).map((r) => r.file)).size, [data]);
  const paramCount = useMemo(() => (data?.routes ?? []).filter((r) => params(r.path).length).length, [data]);

  if (loading) return <Loading label="Finding endpoints…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const total = data.routes.length;
  const markdown = ["| Method | Path | Handler | Source |", "|---|---|---|---|",
    ...filtered.map((r) => `| ${r.method} | \`${r.path}\` | ${r.handler ?? ""} | ${r.file}:${r.line} |`)].join("\n");
  const toggleMethod = (m: string) => setMethods((prev) => { const n = new Set(prev); n.has(m) ? n.delete(m) : n.add(m); return n; });
  const toggleOpen = (id: string) => { const n = new Set(open); n.has(id) ? n.delete(id) : n.add(id); setOpen(n); };
  const selKey = selected ? key(selected) : null;
  const filtering = q.trim() !== "" || methods.size > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">API routes</h1>
        <p className="mt-1 text-dim">Every HTTP endpoint in the code: a map of the URL space, its handlers, and a command to try each one.</p>
      </div>

      {total === 0 ? (
        <p className="rounded-xl border border-line bg-panel p-6 text-center text-sm text-dim">
          No HTTP routes found. Supported: Express, Fastify, Hono, Koa, NestJS, Next.js, SvelteKit, FastAPI, Flask, Django, Gin, Echo, Fiber, Chi, net/http, Axum, Actix, Rocket and hand-written routing.
        </p>
      ) : (
        <>
          {/* Hero: endpoint count + method mix */}
          <div className="rounded-2xl border border-line bg-panel p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-baseline gap-3">
                <span className="text-5xl font-black tracking-tighter">{total}</span>
                <span className="text-dim">endpoints in {files} {files === 1 ? "file" : "files"}</span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-dim">
                <span><b className="text-ink">{data.frameworks.map((f) => f.name).join(", ") || "—"}</b> framework</span>
                <span><b className="text-ink">{paramCount}</b> with path params</span>
                <span><b className={data.duplicates.length ? "text-c-amber" : "text-ink"}>{data.duplicates.length}</b> defined twice</span>
              </div>
            </div>
            <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-raised">
              {counts.map(([m, n]) => <div key={m} title={`${m}: ${n}`} style={{ width: `${(n / total) * 100}%`, background: colorOf(m) }} className="border-r-2 border-panel last:border-r-0" />)}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {counts.map(([m, n]) => (
                <button key={m} onClick={() => toggleMethod(m)}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1 text-xs transition ${methods.has(m) ? "border-accent bg-accent/10" : methods.size ? "border-line opacity-50 hover:opacity-100" : "border-line hover:border-faint"}`}>
                  <Method m={m} /> <b className="font-mono">{n}</b><span className="text-faint">{Math.round((n / total) * 100)}%</span>
                </button>
              ))}
            </div>
          </div>

          {data.duplicates.length > 0 && (
            <Panel title={<span className="flex items-center gap-1.5"><TriangleAlert size={14} className="text-c-amber" /> Defined in more than one place</span>}>
              <ul className="divide-y divide-line">
                {data.duplicates.map((d) => (
                  <li key={`${d.method} ${d.path}`} className="flex flex-wrap items-center gap-3 px-4 py-2">
                    <Method m={d.method} /><PathText p={d.path} className="text-[13px]" />
                    <span className="flex flex-wrap gap-2">
                      {d.locations.map((l) => <Link key={`${l.file}:${l.line}`} to={fileLink(l.file, l.line)} className="font-mono text-[11px] text-dim hover:text-accent">{l.file}:{l.line}</Link>)}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-line bg-panel p-1">
              {([["map", "Route map", Network], ["cards", "Cards", LayoutList]] as const).map(([v, label, Icon]) => (
                <button key={v} onClick={() => setView(v)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${view === v ? "bg-ink font-semibold text-bg" : "text-dim hover:text-ink"}`}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>
            <label className="flex min-w-64 flex-1 items-center gap-2 rounded-xl border border-line bg-panel px-3 focus-within:border-accent">
              <Search size={15} className="text-dim" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by path, handler or file…" className="h-10 flex-1 bg-transparent text-sm outline-none" />
            </label>
            {view === "map" && !filtering && (
              <button onClick={() => setOpen(open.size ? new Set() : new Set(allPaths(tree)))} className="rounded-xl border border-line px-3 py-2 text-sm text-dim hover:text-ink">
                {open.size ? "Collapse all" : "Expand all"}
              </button>
            )}
            <CopyButton text={markdown} label="Markdown" />
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[1fr_340px]">
            <div className="min-w-0">
              {filtered.length === 0 ? <p className="rounded-xl border border-line bg-panel p-6 text-sm text-dim">No routes match.</p>
                : view === "map" ? (
                  <div className="rounded-2xl border border-line bg-panel p-4">
                    <ul><TreeRow node={tree} depth={0} selected={selKey} onSelect={setSelected} open={open} toggle={toggleOpen} forceOpen={filtering} /></ul>
                  </div>
                ) : (
                  <div className="grid gap-2.5">
                    {[...filtered].sort((a, b) => a.path.localeCompare(b.path) || byMethod(a.method, b.method)).map((r) => (
                      <button key={key(r)} onClick={() => setSelected(r)}
                        className={`group flex items-center gap-3 overflow-hidden rounded-xl border bg-panel py-2.5 pl-0 pr-4 text-left transition hover:-translate-y-px hover:shadow-lg ${selKey === key(r) ? "border-accent" : "border-line"}`}>
                        <span className="h-10 w-1.5 shrink-0 rounded-r" style={{ background: colorOf(r.method) }} />
                        <Method m={r.method} />
                        <span className="min-w-0 flex-1">
                          <PathText p={r.path} className="block truncate text-[13px] font-semibold" />
                          <span className="block truncate font-mono text-[11px] text-faint">{r.handler && r.handler !== "(inline)" ? `${r.handler} · ` : ""}{r.file}:{r.line}</span>
                        </span>
                        <ChevronRight size={15} className="text-faint transition group-hover:translate-x-0.5 group-hover:text-ink" />
                      </button>
                    ))}
                  </div>
                )}
            </div>
            <div className="lg:sticky lg:top-4">
              {selected ? (
                <Detail r={selected} onClose={() => setSelected(null)} onSelect={setSelected}
                  siblings={data.routes.filter((s) => s.path === selected.path && key(s) !== key(selected))} />
              ) : (
                <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-dim">
                  <Network size={28} className="mx-auto mb-2 text-faint" />
                  Click a coloured method chip to see the handler, where it's defined, its parameters and a <code className="font-mono">curl</code> command.
                </div>
              )}
            </div>
          </div>
        </>
      )}
      <p className="flex items-center gap-1.5 text-xs text-faint"><Info size={11} /> Static detection: routes built from variables or loops at runtime won't appear.</p>
    </div>
  );
}

function allPaths(n: TreeNode): string[] {
  return [n.full, ...[...n.children.values()].flatMap(allPaths)];
}
