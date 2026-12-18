import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Link, useParams } from "react-router";
import { Star, Search } from "lucide-react";
import { Layout } from "../components/Layout";
import { ToolCard } from "../components/ToolCard";
import { OpenRepo } from "../components/OpenRepo";
import { IconTile, Loading } from "../components/ui";
import { categories, categoryById, toolById, tools, toolsIn, type Tool } from "../tools/registry";
import { useRepo } from "../lib/repo";
import { Overview } from "../tools/Overview";
import { FileExplorer } from "../tools/FileExplorer";
import { SetupDoctor } from "../tools/SetupDoctor";
import { EnvMap } from "../tools/EnvMap";
import { CodeSearch } from "../tools/CodeSearch";
import { DependencyGraph } from "../tools/DependencyGraph";
import { BlastRadius } from "../tools/BlastRadius";
import { Hotspots } from "../tools/Hotspots";
import { CoChange } from "../tools/CoChange";
import { Ownership } from "../tools/Ownership";
import { DeadCode } from "../tools/DeadCode";
import { ArchDiff } from "../tools/ArchDiff";
import { ApiRoutes } from "../tools/ApiRoutes";
import { SecretsScan } from "../tools/SecretsScan";
import { VulnDeps } from "../tools/VulnDeps";
import { McpServer } from "../tools/McpServer";
import { ContextPack } from "../tools/ContextPack";
import { DocsGenerator } from "../tools/DocsGenerator";
import { ArchitectureDiagram } from "../tools/ArchitectureDiagram";
import { SymbolExplorer } from "../tools/SymbolExplorer";
import { DataModel } from "../tools/DataModel";
import { CodebaseTour } from "../tools/CodebaseTour";
import { GoodFirstFiles } from "../tools/GoodFirstFiles";
import { DocsDrift } from "../tools/DocsDrift";
import { HtmlReport } from "../tools/HtmlReport";
import { ApiReverseBuilder } from "../tools/ApiReverseBuilder";
import { TestGaps } from "../tools/TestGaps";
import { TrustCheck } from "../tools/TrustCheck";
import { ContributorHub } from "../tools/ContributorHub";
import { PrReview } from "../tools/PrReview";

const IMPLEMENTATIONS: Record<string, ComponentType> = {
  overview: Overview,
  "file-explorer": FileExplorer,
  "setup-doctor": SetupDoctor,
  "env-map": EnvMap,
  "code-search": CodeSearch,
  "dependency-graph": DependencyGraph,
  "blast-radius": BlastRadius,
  hotspots: Hotspots,
  "co-change": CoChange,
  ownership: Ownership,
  "dead-code": DeadCode,
  "arch-diff": ArchDiff,
  routes: ApiRoutes,
  "api-reverse-builder": ApiReverseBuilder,
  "pr-review": PrReview,
  "test-gaps": TestGaps,
  trust: TrustCheck,
  secrets: SecretsScan,
  vulns: VulnDeps,
  "mcp-server": McpServer,
  "context-pack": ContextPack,
  "docs-generator": DocsGenerator,
  "architecture-diagram": ArchitectureDiagram,
  symbols: SymbolExplorer,
  "data-model": DataModel,
  tour: CodebaseTour,
  "contributor-hub": ContributorHub,
  "first-files": GoodFirstFiles,
  "docs-drift": DocsDrift,
  "html-report": HtmlReport,
};

export function CategoryPage() {
  const { categoryId = "" } = useParams();
  const cat = categoryById(categoryId);
  if (!cat) return <NotFound />;
  const idx = categories.indexOf(cat);
  const list = toolsIn(cat.id);
  return (
    <Layout crumbs={<><Link to="/" className="hover:text-ink">Home</Link> · {String(idx + 1).padStart(2, "0")} / {categories.length} · {cat.name}</>}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="hatch relative overflow-hidden rounded-2xl border border-line p-8" style={{ background: `color-mix(in oklab, ${cat.color} 14%, var(--color-panel))` }}>
          <cat.icon size={220} strokeWidth={1} className="pointer-events-none absolute -right-6 -top-6 opacity-10" style={{ color: cat.color }} />
          <div className="flex items-center gap-2 text-sm text-dim">
            <span className="rounded bg-ink px-1.5 font-mono text-xs text-bg">{String(idx + 1).padStart(2, "0")}</span> Category
          </div>
          <h1 className="mt-3 text-5xl font-extrabold tracking-tight">{cat.title}</h1>
          <p className="mt-3 text-lg text-dim">{cat.blurb}</p>
          <div className="mt-5 flex items-center gap-3 text-sm">
            <span className="rounded-lg bg-ink px-2.5 py-1 font-medium text-bg">{list.length} tools</span>
            <span className="flex items-center gap-1.5 text-dim"><span className="h-1.5 w-1.5 rounded-full bg-accent" /> Everything runs locally</span>
          </div>
        </div>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.filter((t) => t.featured).map((t) => <ToolCard key={t.id} tool={t} big />)}
          {list.filter((t) => !t.featured).map((t) => <ToolCard key={t.id} tool={t} />)}
        </div>
      </div>
    </Layout>
  );
}

export function AllTools() {
  const [q, setQ] = useState("");
  const [onlyReady, setOnlyReady] = useState(false);
  const match = (t: Tool) =>
    (!onlyReady || t.status === "ready") &&
    `${t.name} ${t.description} ${t.keywords ?? ""}`.toLowerCase().includes(q.trim().toLowerCase());
  return (
    <Layout crumbs="All tools">
      <div className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="text-4xl font-extrabold tracking-tight">All {tools.length} tools</h1>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <label className="flex min-w-64 flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-3">
            <Search size={15} className="text-dim" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter tools…" className="h-10 flex-1 bg-transparent text-sm outline-none" />
          </label>
          <label className="flex items-center gap-2 text-sm text-dim">
            <input type="checkbox" checked={onlyReady} onChange={(e) => setOnlyReady(e.target.checked)} className="accent-[var(--color-accent)]" /> Ready only
          </label>
        </div>
        {categories.map((c) => {
          const list = toolsIn(c.id).filter(match);
          if (!list.length) return null;
          return (
            <section key={c.id} className="mt-8">
              <h2 className="mb-3 flex items-center gap-2 font-semibold"><IconTile icon={c.icon} color={c.color} size={22} /> {c.name}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map((t) => <ToolCard key={t.id} tool={t} />)}</div>
            </section>
          );
        })}
      </div>
    </Layout>
  );
}

export function SavedList({ kind }: { kind: "favorites" | "recent" }) {
  const { favorites, recentTools } = useRepo();
  const ids = kind === "favorites" ? favorites : recentTools;
  const list = ids.map(toolById).filter(Boolean) as Tool[];
  return (
    <Layout crumbs={kind === "favorites" ? "Favorites" : "Recent"}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="text-4xl font-extrabold tracking-tight">{kind === "favorites" ? "Favorites" : "Recently used"}</h1>
        {list.length === 0 ? (
          <p className="mt-4 text-dim">
            {kind === "favorites" ? <>Hover a tool card and tap the <Star size={13} className="inline" /> to pin it here.</> : "Tools you open show up here."}
          </p>
        ) : (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map((t) => <ToolCard key={t.id} tool={t} />)}</div>
        )}
      </div>
    </Layout>
  );
}

export function ToolPage() {
  const { toolId = "" } = useParams();
  const tool = toolById(toolId);
  const { repo, ready, favorites, toggleFavorite, touchTool, mode } = useRepo();
  useEffect(() => { if (tool) touchTool(tool.id); }, [tool?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const related = useMemo(() => (tool ? toolsIn(tool.category).filter((t) => t.id !== tool.id) : []), [tool]);
  if (!tool) return <NotFound />;

  const cat = categoryById(tool.category)!;
  const Impl = IMPLEMENTATIONS[tool.id];
  const fav = favorites.includes(tool.id);

  return (
    <Layout
      crumbs={
        <span className="flex items-center gap-3">
          <IconTile icon={tool.icon} color={cat.color} size={32} />
          <span className="leading-tight">
            <Link to={`/${cat.id}`} className="block text-xs text-dim hover:text-ink">{cat.name}</Link>
            <span className="block text-[15px] font-bold text-ink">{tool.name}</span>
          </span>
          <button onClick={() => toggleFavorite(tool.id)} className={`rounded-md p-1.5 hover:bg-raised ${fav ? "text-c-amber" : "text-dim"}`} aria-label="Favorite">
            <Star size={16} fill={fav ? "currentColor" : "none"} />
          </button>
        </span>
      }
    >
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!ready ? <Loading label="Connecting…" /> : tool.status === "soon" || !Impl ? (
            <ComingSoon tool={tool} related={related} />
          ) : !repo && !tool.noRepo && !(mode === "hosted" && tool.id === "mcp-server") ? (
            <div className="mx-auto max-w-xl px-6 py-16">
              <p className="mb-4 text-center text-dim">Open a repo to use <b className="text-ink">{tool.name}</b>.</p>
              <OpenRepo />
            </div>
          ) : (
            <Impl key={repo?.openedAt ?? "none"} />
          )}
        </div>
        <footer className="flex shrink-0 items-center justify-between border-t border-line px-4 py-1.5 text-xs text-faint">
          <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-accent" /> {repo ? repo.root : "No repo open"}</span>
          <span>{mode === "hosted" ? "Read-only · temporary copy · never runs the code" : "Runs on this machine · nothing uploaded"}</span>
        </footer>
      </div>
    </Layout>
  );
}

function ComingSoon({ tool, related }: { tool: Tool; related: Tool[] }) {
  const cat = categoryById(tool.category)!;
  return (
    <div className="mx-auto max-w-3xl px-6 py-16 text-center">
      <div className="flex justify-center"><IconTile icon={tool.icon} color={cat.color} size={64} /></div>
      <h1 className="mt-5 text-3xl font-extrabold tracking-tight">{tool.name}</h1>
      <p className="mt-2 text-dim">{tool.description}</p>
      <p className="mt-6 inline-block rounded-lg border border-line px-3 py-1.5 text-sm text-dim">On the roadmap. Not built yet.</p>
      {related.length > 0 && (
        <div className="mt-12 text-left">
          <h2 className="mb-3 text-sm font-semibold text-dim">More in {cat.name}</h2>
          <div className="grid gap-3 sm:grid-cols-2">{related.map((t) => <ToolCard key={t.id} tool={t} />)}</div>
        </div>
      )}
    </div>
  );
}

export function NotFound() {
  return (
    <Layout crumbs="Not found">
      <div className="px-6 py-24 text-center">
        <h1 className="text-4xl font-extrabold">Page not found</h1>
        <Link to="/" className="mt-4 inline-block text-accent">Back home</Link>
      </div>
    </Layout>
  );
}
