import { Link } from "react-router";
import { ArrowUpRight, Star } from "lucide-react";
import { categoryById, type Tool } from "../tools/registry";
import { useRepo } from "../lib/repo";
import { IconTile } from "./ui";

export function ToolCard({ tool, big = false }: { tool: Tool; big?: boolean }) {
  const cat = categoryById(tool.category)!;
  const { favorites, toggleFavorite } = useRepo();
  const fav = favorites.includes(tool.id);
  const soon = tool.status === "soon";

  return (
    <div className={`group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition hover:border-faint ${soon ? "opacity-70" : ""}`}>
      {big && (
        <div className="hatch flex h-28 items-center justify-center border-b border-line" style={{ background: `color-mix(in oklab, ${cat.color} 9%, transparent)` }}>
          <IconTile icon={tool.icon} color={cat.color} size={52} />
        </div>
      )}
      <Link to={`/tools/${tool.id}`} className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-center gap-3">
          {!big && <IconTile icon={tool.icon} color={cat.color} size={30} />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 font-semibold">
              {tool.name}
              {soon && <span className="rounded border border-line px-1 text-[10px] font-normal text-faint">soon</span>}
            </div>
          </div>
          <ArrowUpRight size={15} className="text-faint opacity-0 transition group-hover:opacity-100" />
        </div>
        <p className="text-sm leading-snug text-dim">{tool.description}</p>
      </Link>
      <button
        onClick={() => toggleFavorite(tool.id)}
        className={`absolute right-2 top-2 rounded-md p-1.5 ${fav ? "text-c-amber" : "text-faint opacity-0 group-hover:opacity-100"} hover:bg-raised`}
        aria-label={fav ? "Remove from favorites" : "Add to favorites"}
      >
        <Star size={14} fill={fav ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
