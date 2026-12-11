import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Search } from "lucide-react";
import { useApi } from "../lib/api";
import { ErrorBox, Loading } from "../components/ui";
import { fileLink } from "./Overview";

interface Hit { file: string; line: number; text: string }
interface Data { hits: Hit[]; engine: string; truncated: boolean }

export function CodeSearch() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [regex, setRegex] = useState(params.get("regex") === "1");
  const [cs, setCs] = useState(params.get("case") === "1");
  const committed = params.get("q") ?? "";

  // Debounce typing into the URL; the URL drives the request.
  useEffect(() => {
    const t = setTimeout(() => {
      const next: Record<string, string> = {};
      if (q) next.q = q;
      if (regex) next.regex = "1";
      if (cs) next.case = "1";
      setParams(next, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [q, regex, cs, setParams]);

  const path = committed ? `/tools/search?q=${encodeURIComponent(committed)}${regex ? "&regex=1" : ""}${cs ? "&case=1" : ""}` : null;
  const { data, error, loading } = useApi<Data>(path);

  const grouped = useMemo(() => {
    const m = new Map<string, Hit[]>();
    for (const h of data?.hits ?? []) m.set(h.file, [...(m.get(h.file) ?? []), h]);
    return [...m.entries()];
  }, [data]);

  const highlight = (text: string) => {
    if (!committed) return text;
    try {
      const re = new RegExp(regex ? committed : committed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), cs ? "g" : "gi");
      const parts: React.ReactNode[] = [];
      let last = 0;
      for (const m of text.matchAll(re)) {
        if (!m[0]) break;
        parts.push(text.slice(last, m.index), <mark key={m.index} className="rounded-sm bg-c-amber/30 text-ink">{m[0]}</mark>);
        last = m.index! + m[0].length;
      }
      parts.push(text.slice(last));
      return parts;
    } catch { return text; }
  };

  const Toggle = ({ on, set, label, title }: { on: boolean; set: (v: boolean) => void; label: string; title: string }) => (
    <button title={title} onClick={() => set(!on)} className={`rounded-md px-2 py-1 font-mono text-xs ${on ? "bg-ink text-bg" : "text-dim hover:bg-raised"}`}>{label}</button>
  );

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 focus-within:border-accent">
        <Search size={16} className="text-dim" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the code…" className="h-12 flex-1 bg-transparent font-mono text-sm outline-none" />
        <Toggle on={cs} set={setCs} label="Aa" title="Match case" />
        <Toggle on={regex} set={setRegex} label=".*" title="Regular expression" />
      </div>

      <div className="mt-2 h-5 text-xs text-faint">
        {data && committed && <>{data.hits.length}{data.truncated && "+"} matches in {grouped.length} files · {data.engine}</>}
      </div>

      {loading && <Loading label="Searching…" />}
      {error && <ErrorBox message={error} />}
      {!committed && <p className="mt-10 text-center text-sm text-dim">Type to search every file in the repo. Ignored files (.gitignore) are skipped.</p>}

      <div className="mt-2 space-y-3">
        {!loading && grouped.map(([file, hits]) => (
          <div key={file} className="overflow-hidden rounded-xl border border-line bg-panel">
            <Link to={fileLink(file)} className="flex items-center justify-between border-b border-line px-3 py-1.5 font-mono text-xs hover:text-accent">
              {file} <span className="text-faint">{hits.length}</span>
            </Link>
            {hits.map((h) => (
              <Link key={h.line} to={fileLink(h.file, h.line)} className="flex gap-3 px-3 py-1 font-mono text-[12.5px] hover:bg-raised">
                <span className="w-10 shrink-0 text-right text-faint">{h.line}</span>
                <span className="truncate whitespace-pre">{highlight(h.text)}</span>
              </Link>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
