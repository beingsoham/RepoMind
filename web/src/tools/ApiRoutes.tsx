import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Info, Search, TriangleAlert } from "lucide-react";
import { useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Route { method: string; path: string; file: string; line: number; handler: string | null; framework: string }
interface Data {
  routes: Route[];
  frameworks: { name: string; count: number }[];
  duplicates: { method: string; path: string; locations: { file: string; line: number }[] }[];
}

const METHOD_COLOR: Record<string, string> = {
  GET: "var(--color-c-green)", POST: "var(--color-c-blue)", PUT: "var(--color-c-amber)", PATCH: "var(--color-c-orange)",
  DELETE: "var(--color-c-rose)", ANY: "var(--color-c-slate)", WS: "var(--color-c-violet)",
};

function Method({ m }: { m: string }) {
  const c = METHOD_COLOR[m] ?? "var(--color-c-cyan)";
  return (
    <span className="inline-block w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center font-mono text-[11px] font-bold"
      style={{ color: c, background: `color-mix(in oklab, ${c} 14%, transparent)` }}>
      {m}
    </span>
  );
}

/** Highlight :id, {id}, <id> and * segments. */
function PathText({ p }: { p: string }) {
  return (
    <span className="font-mono text-[13px]">
      {p.split(/(:[\w]+|\{[^}]+\}|<[^>]+>|\*\w*)/g).map((part, i) =>
        /^(:|\{|<|\*)/.test(part) ? <span key={i} className="text-c-amber">{part}</span> : <span key={i}>{part}</span>)}
    </span>
  );
}

const group = (p: string) => "/" + (p.split("/").filter(Boolean)[0] ?? "");

export function ApiRoutes() {
  const { data, error, loading } = useApi<Data>("/tools/routes");
  const [q, setQ] = useState("");
  const [methods, setMethods] = useState<Set<string>>(new Set());

  const allMethods = useMemo(() => [...new Set((data?.routes ?? []).map((r) => r.method))].sort(), [data]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.routes ?? []).filter((r) =>
      (!methods.size || methods.has(r.method)) &&
      (!needle || `${r.method} ${r.path} ${r.handler ?? ""} ${r.file}`.toLowerCase().includes(needle)));
  }, [data, q, methods]);
  const groups = useMemo(() => {
    const m = new Map<string, Route[]>();
    for (const r of filtered) m.set(group(r.path), [...(m.get(group(r.path)) ?? []), r]);
    return [...m.entries()];
  }, [filtered]);

  if (loading) return <Loading label="Finding endpoints…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const markdown = ["| Method | Path | Handler | Source |", "|---|---|---|---|",
    ...filtered.map((r) => `| ${r.method} | \`${r.path}\` | ${r.handler ?? ""} | ${r.file}:${r.line} |`)].join("\n");
  const toggle = (m: string) => setMethods((prev) => { const n = new Set(prev); n.has(m) ? n.delete(m) : n.add(m); return n; });

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">API routes</h1>
        <p className="mt-1 text-dim">Every HTTP endpoint in the code, with its handler and where it's defined.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Endpoints" value={data.routes.length} />
        <Stat label="Frameworks" value={data.frameworks.length} hint={data.frameworks.map((f) => `${f.name} (${f.count})`).join(", ") || "none detected"} />
        <Stat label="Defined twice" value={data.duplicates.length} hint="same method + path in 2+ files" />
      </div>

      {data.routes.length === 0 ? (
        <p className="rounded-xl border border-line bg-panel p-6 text-center text-sm text-dim">
          No HTTP routes found. Supported: Express, Fastify, Hono, Koa, NestJS, Next.js, SvelteKit, FastAPI, Flask, Django, Gin, Echo, Fiber, Chi, net/http, Axum, Actix, Rocket and hand-written routing.
        </p>
      ) : (
        <>
          {data.duplicates.length > 0 && (
            <Panel title={<span className="flex items-center gap-1.5"><TriangleAlert size={14} className="text-c-amber" /> Defined in more than one place</span>}>
              <ul className="divide-y divide-line">
                {data.duplicates.map((d) => (
                  <li key={`${d.method} ${d.path}`} className="flex flex-wrap items-center gap-3 px-4 py-2">
                    <Method m={d.method} /><PathText p={d.path} />
                    <span className="flex flex-wrap gap-2">
                      {d.locations.map((l) => <Link key={`${l.file}:${l.line}`} to={fileLink(l.file, l.line)} className="font-mono text-[11px] text-dim hover:text-accent">{l.file}:{l.line}</Link>)}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-64 flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-3 focus-within:border-accent">
              <Search size={15} className="text-dim" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by path, handler or file…" className="h-10 flex-1 bg-transparent text-sm outline-none" />
            </label>
            {allMethods.map((m) => (
              <button key={m} onClick={() => toggle(m)} className={`rounded-md border px-2 py-1 font-mono text-xs ${methods.has(m) ? "border-ink bg-ink text-bg" : "border-line text-dim hover:text-ink"}`}>{m}</button>
            ))}
            <CopyButton text={markdown} label="Markdown" />
          </div>

          {groups.map(([g, list]) => (
            <Panel key={g} title={<span className="font-mono">{g}</span>} right={<span className="text-xs text-faint">{list.length}</span>}>
              <ul className="divide-y divide-line">
                {list.map((r) => (
                  <li key={`${r.method} ${r.path} ${r.file}:${r.line}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-1.5 hover:bg-raised">
                    <Method m={r.method} />
                    <div className="min-w-0">
                      <PathText p={r.path} />
                      {r.handler && <span className="ml-2 font-mono text-[11px] text-faint">→ {r.handler}</span>}
                    </div>
                    <Link to={fileLink(r.file, r.line)} className="truncate text-right font-mono text-[11px] text-dim hover:text-accent" title={`${r.framework} · ${r.file}:${r.line}`}>
                      {r.file}:{r.line}
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
          {filtered.length === 0 && <p className="text-sm text-dim">No routes match.</p>}
        </>
      )}
      <p className="flex items-center gap-1.5 text-xs text-faint"><Info size={11} /> Static detection: routes built from variables or loops at runtime won't appear.</p>
    </div>
  );
}
