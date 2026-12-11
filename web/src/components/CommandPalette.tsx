import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Search } from "lucide-react";
import { categories, categoryById, tools } from "../tools/registry";
import { IconTile, Kbd } from "./ui";

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const nav = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const items = [
      ...tools.map((t) => ({ kind: "tool" as const, id: t.id, name: t.name, sub: t.description, icon: t.icon, color: categoryById(t.category)!.color, soon: t.status === "soon", hay: `${t.name} ${t.description} ${t.keywords ?? ""}` })),
      ...categories.map((c) => ({ kind: "cat" as const, id: c.id, name: c.name, sub: c.blurb, icon: c.icon, color: c.color, soon: false, hay: `${c.name} ${c.blurb}` })),
    ];
    if (!needle) return items.filter((i) => i.kind === "tool").slice(0, 9);
    return items
      .map((i) => ({ i, score: i.name.toLowerCase().startsWith(needle) ? 3 : i.name.toLowerCase().includes(needle) ? 2 : i.hay.toLowerCase().includes(needle) ? 1 : 0 }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.i)
      .slice(0, 12);
  }, [q]);

  const go = (r: (typeof results)[number]) => { nav(r.kind === "tool" ? `/tools/${r.id}` : `/${r.id}`); onClose(); };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[12vh]" onMouseDown={onClose}>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={16} className="text-dim" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, results.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
              if (e.key === "Enter" && results[idx]) go(results[idx]);
            }}
            placeholder="Search tools and categories…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul className="max-h-96 overflow-y-auto p-2">
          {results.length === 0 && <li className="p-4 text-sm text-dim">No tools match “{q}”.</li>}
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.id}`}>
              <button
                onMouseEnter={() => setIdx(i)}
                onClick={() => go(r)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${i === idx ? "bg-raised" : ""}`}
              >
                <IconTile icon={r.icon} color={r.color} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {r.name} {r.kind === "cat" && <span className="text-xs text-faint">· category</span>}
                    {r.soon && <span className="ml-1 text-xs text-faint">· soon</span>}
                  </span>
                  <span className="block truncate text-xs text-dim">{r.sub}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
