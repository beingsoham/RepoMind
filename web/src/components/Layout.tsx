import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { ChevronDown, ChevronRight, Clock, Coffee, FolderGit2, Home, LayoutGrid, PanelLeft, Search, Star } from "lucide-react";
import { SITE } from "../site";
import { categories, toolsIn, toolById } from "../tools/registry";
import { useRepo } from "../lib/repo";
import { CHAI_THANKED, ChaiModal } from "./ChaiModal";
import { CreditLine } from "./Credit";
import { usePref } from "../lib/prefs";
import { CommandPalette } from "./CommandPalette";
import { LiquidGlassToggle } from "./Glass";
import { ThemeToggle } from "./ThemeToggle";
import { IconTile, Kbd } from "./ui";

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-md" aria-label="RepoMind home">
      <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1" y="1" width="22" height="22" rx="5" fill="var(--color-raised)" stroke="var(--color-line)" />
        <circle cx="8" cy="8" r="3" fill="var(--color-accent)" />
        <circle cx="16" cy="16" r="3" fill="var(--color-c-blue)" />
        <circle cx="16" cy="7" r="1.6" fill="var(--color-c-amber)" />
        <path d="M10 10l4 4M10.5 7.6l4-.4" stroke="var(--color-ink)" strokeWidth="1.4" />
      </svg>
      <span className="text-[15px] font-extrabold tracking-tight">RepoMind</span>
    </Link>
  );
}

function Sidebar({ onSearch, collapsed }: { onSearch: () => void; collapsed: boolean }) {
  const { pathname } = useLocation();
  const { mode } = useRepo();
  const [chai, setChai] = useState(false);
  const [thanked] = usePref(CHAI_THANKED);
  const activeTool = pathname.startsWith("/tools/") ? toolById(pathname.split("/")[2]) : undefined;
  const activeCat = activeTool?.category ?? categories.find((c) => pathname === `/${c.id}`)?.id;
  const [open, setOpen] = useState<string | null>(activeCat ?? null);
  useEffect(() => { if (activeCat) setOpen(activeCat); }, [activeCat]);

  if (collapsed) return null;

  const navCls = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? "bg-ink text-bg" : "text-ink/90 hover:bg-raised"}`;

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-14 items-center px-4"><Logo /></div>
      <div className="px-3">
        <button
          onClick={onSearch}
          className="flex w-full items-center gap-2 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-dim hover:text-ink"
        >
          <Search size={15} /> <span className="flex-1 text-left">Search tools</span> <Kbd>Ctrl K</Kbd>
        </button>
      </div>
      <nav className="mt-3 flex-1 overflow-y-auto px-3 pb-4">
        <div className="space-y-0.5">
          <NavLink to="/" end className={navCls}><Home size={16} /> Home</NavLink>
          <NavLink to="/tools" end className={navCls}><LayoutGrid size={16} /> All tools</NavLink>
          <NavLink to="/favorites" className={navCls}><Star size={16} /> Favorites</NavLink>
          <NavLink to="/recent" className={navCls}><Clock size={16} /> Recent</NavLink>
        </div>
        <div className="mb-1.5 mt-5 px-3 text-xs font-medium text-faint">Tools</div>
        <div className="space-y-0.5">
          {categories.map((c) => {
            const list = toolsIn(c.id);
            const isOpen = open === c.id;
            const isActive = activeCat === c.id;
            return (
              <div key={c.id}>
                <div className={`flex items-center rounded-lg ${isActive ? "bg-raised" : "hover:bg-raised"}`}>
                  <Link to={`/${c.id}`} className="flex flex-1 items-center gap-2.5 px-3 py-1.5 text-sm font-medium">
                    <IconTile icon={c.icon} color={c.color} size={20} /> {c.name}
                  </Link>
                  <span className="font-mono text-[11px] font-bold text-dim">{list.length}</span>
                  <button
                    className="px-2 py-1.5 text-faint hover:text-ink"
                    onClick={() => setOpen(isOpen ? null : c.id)}
                    aria-label={`${isOpen ? "Collapse" : "Expand"} ${c.name}`}
                  >
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                </div>
                {isOpen && (
                  <div className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-line pl-2">
                    {list.map((t) => (
                      <NavLink
                        key={t.id}
                        to={`/tools/${t.id}`}
                        className={({ isActive }) =>
                          `flex items-center justify-between rounded-md px-2 py-1 text-[13px] ${isActive ? "bg-ink text-bg font-medium" : "text-dim hover:text-ink hover:bg-raised"}`}
                      >
                        {t.name}
                        {t.status === "soon" && <span className="text-[10px] text-faint">soon</span>}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </nav>
      <div className="space-y-2 border-t border-line px-3 py-3 text-xs">
        {SITE.upiId ? (
          <button type="button" onClick={() => setChai(true)} className={`${supportCls} w-full`}><Coffee size={17} strokeWidth={2.3} /> {SITE.supportLabel}</button>
        ) : SITE.support ? (
          <a href={SITE.support} target="_blank" rel="noreferrer noopener" className={supportCls}><Coffee size={17} strokeWidth={2.3} /> {SITE.supportLabel}</a>
        ) : (
          <Link to="/contact" className={supportCls}><Coffee size={17} strokeWidth={2.3} /> {SITE.supportLabel}</Link>
        )}
        {chai && <ChaiModal onClose={() => setChai(false)} />}
        {thanked && <div className="text-center text-[11px] font-semibold text-c-amber">Thanks for the chai! 🙏</div>}
        <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 pt-1 text-xs font-medium text-dim">
          {[["/about", "About"], ["/contact", "Contact"], ["/privacy", "Privacy"], ["/settings", "Settings"]].map(([to, label]) => (
            <NavLink key={to} to={to} className={({ isActive }) => isActive ? "text-ink underline underline-offset-4" : "hover:text-ink"}>{label}</NavLink>
          ))}
        </div>
        <div className="text-center text-faint">{mode === "hosted" ? "Public repos · no account · no cloud AI" : "100% local · no account · no cloud AI"}</div>
        <CreditLine />
      </div>
    </aside>
  );
}

const supportCls = "flex items-center justify-center gap-2.5 rounded-lg bg-c-amber px-4 py-2.5 text-[15px] font-bold text-[#16140f] shadow-[inset_0_1px_0_rgb(255_255_255/.4)] transition hover:brightness-105";

function Topbar({ crumbs, onToggleSidebar }: { crumbs: ReactNode; onToggleSidebar: () => void }) {
  const { repo, mode } = useRepo();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4">
      <button onClick={onToggleSidebar} className="rounded-md p-1.5 text-dim hover:bg-raised hover:text-ink" aria-label="Toggle sidebar">
        <PanelLeft size={17} />
      </button>
      <div className="min-w-0 flex-1 truncate text-sm text-dim">{crumbs}</div>
      {repo ? (
        <Link to="/" title={repo.root} className="flex max-w-72 items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm hover:bg-raised">
          <FolderGit2 size={15} className="text-accent" />
          <span className="truncate font-medium">{repo.name}</span>
          <span className="text-xs text-faint">{repo.fileCount.toLocaleString()} files</span>
        </Link>
      ) : (
        <Link to="/" className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-sm text-dim hover:text-ink">No repo open</Link>
      )}
      <span className="flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-semibold text-accent-ink">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-ink" /> {mode === "hosted" ? "Web" : "Local"}
      </span>
      <LiquidGlassToggle />
      <ThemeToggle />
    </header>
  );
}

export function Layout({ children, crumbs }: { children: ReactNode; crumbs?: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full">
      <Sidebar onSearch={() => setPaletteOpen(true)} collapsed={collapsed} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar crumbs={crumbs} onToggleSidebar={() => setCollapsed(!collapsed)} />
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
