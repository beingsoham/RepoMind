import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Search } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { ErrorBox, Loading } from "../components/ui";
import { fileLink } from "./Overview";

interface Sym { name: string; kind: string; file: string; line: number; exported: boolean; signature: string }
interface Data { total: number; matched: number; counts: Record<string, number>; symbols: Sym[] }

const KIND_COLOR: Record<string, string> = {
  function: "var(--color-c-blue)", method: "var(--color-c-cyan)", class: "var(--color-c-violet)", component: "var(--color-c-green)",
  interface: "var(--color-c-amber)", type: "var(--color-c-amber)", enum: "var(--color-c-orange)", struct: "var(--color-c-violet)",
  trait: "var(--color-c-rose)", constant: "var(--color-c-slate)",
};

export function SymbolExplorer() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const kind = params.get("kind") ?? "";
  const exported = params.get("exported") === "1";

  useEffect(() => {
    const t = setTimeout(() => {
      const next = new URLSearchParams(params);
      q ? next.set("q", q) : next.delete("q");
      setParams(next, { replace: true });
    }, 200);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = `/tools/symbols?q=${encodeURIComponent(params.get("q") ?? "")}${kind ? `&kind=${kind}` : ""}${exported ? "&exported=1" : ""}`;
  const { data, error, loading } = useApi<Data>(query);
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); setParams(n, { replace: true }); };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Symbol explorer</h1>
        <p className="mt-1 text-dim">Every function, class, type and constant in JS/TS, Python, Go, Rust, Java and Kotlin. Jump straight to the definition.</p>
      </div>
      <label className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 focus-within:border-accent">
        <Search size={16} className="text-dim" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a symbol by name…" className="h-12 flex-1 bg-transparent font-mono text-sm outline-none" />
      </label>
      {data && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => set("kind", null)} className={`rounded-md border px-2 py-1 text-xs ${!kind ? "border-ink bg-ink text-bg" : "border-line text-dim hover:text-ink"}`}>all {fmt(data.total)}</button>
          {Object.entries(data.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
            <button key={k} onClick={() => set("kind", k === kind ? null : k)} className={`rounded-md border px-2 py-1 text-xs ${k === kind ? "border-ink bg-ink text-bg" : "border-line text-dim hover:text-ink"}`}>{k} {fmt(n)}</button>
          ))}
          <label className="ml-auto flex items-center gap-1.5 text-xs text-dim">
            <input type="checkbox" checked={exported} onChange={(e) => set("exported", e.target.checked ? "1" : null)} className="accent-[var(--color-accent)]" /> exported / public only
          </label>
        </div>
      )}
      {loading && <Loading label="Indexing symbols…" />}
      {error && <ErrorBox message={error} />}
      {data && !loading && (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          <div className="border-b border-line px-4 py-2 text-xs text-faint">{fmt(data.matched)} match{data.matched === 1 ? "" : "es"}{data.matched > data.symbols.length && `, showing ${data.symbols.length}`}</div>
          <ul className="divide-y divide-line">
            {data.symbols.map((s) => (
              <li key={`${s.file}:${s.line}:${s.name}`} className="grid grid-cols-[86px_1fr_auto] items-center gap-3 px-4 py-1.5 hover:bg-raised">
                <span className="truncate text-center font-mono text-[10px] font-bold uppercase" style={{ color: KIND_COLOR[s.kind] }}>{s.kind}</span>
                <Link to={fileLink(s.file, s.line)} className="min-w-0">
                  <span className="font-mono text-sm font-semibold">{s.name}</span>
                  {!s.exported && <span className="ml-2 text-[10px] text-faint">private</span>}
                  <span className="block truncate font-mono text-[11px] text-faint">{s.signature}</span>
                </Link>
                <span className="flex items-center gap-3 text-right">
                  <Link to={`/tools/code-search?q=${encodeURIComponent(s.name)}`} className="text-[11px] text-dim hover:text-accent">usages</Link>
                  <Link to={fileLink(s.file, s.line)} className="max-w-56 truncate font-mono text-[11px] text-dim hover:text-accent">{s.file}:{s.line}</Link>
                </span>
              </li>
            ))}
          </ul>
          {data.symbols.length === 0 && <p className="p-4 text-sm text-dim">No symbols match.</p>}
        </div>
      )}
    </div>
  );
}
