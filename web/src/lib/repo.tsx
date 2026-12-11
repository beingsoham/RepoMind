// App-wide state: the open repository, favorites and recently used tools.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, useLocalList } from "./api";

export interface RepoInfo { name: string; root: string; source?: string; isGit: boolean; fileCount: number; openedAt: string; truncated: boolean }

export type Mode = "local" | "hosted";

interface Ctx {
  mode: Mode;
  gitHosts: string[];
  repo: RepoInfo | null;
  ready: boolean;
  open: (input: string) => Promise<RepoInfo>;
  favorites: string[];
  toggleFavorite: (id: string) => void;
  recentTools: string[];
  touchTool: (id: string) => void;
}

const RepoContext = createContext<Ctx | null>(null);

export function RepoProvider({ children }: { children: ReactNode }) {
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("local");
  const [gitHosts, setGitHosts] = useState<string[]>([]);
  const [favorites, setFavorites] = useLocalList("repomind:favorites");
  const [recentTools, setRecentTools] = useLocalList("repomind:recent-tools");

  useEffect(() => {
    Promise.all([
      api<RepoInfo | null>("/repo").then(setRepo).catch(() => {}),
      api<{ mode: Mode; gitHosts?: string[] }>("/info").then((i) => { setMode(i.mode); setGitHosts(i.gitHosts ?? []); }).catch(() => {}),
    ]).finally(() => setReady(true));
  }, []);

  const value: Ctx = {
    mode,
    gitHosts,
    repo,
    ready,
    open: async (input) => {
      const r = await api<RepoInfo>("/repo/open", { method: "POST", body: JSON.stringify({ input }) });
      setRepo(r);
      return r;
    },
    favorites,
    toggleFavorite: (id) => setFavorites(favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id]),
    recentTools,
    touchTool: (id) => setRecentTools([id, ...recentTools.filter((t) => t !== id)].slice(0, 8)),
  };
  return <RepoContext.Provider value={value}>{children}</RepoContext.Provider>;
}

export function useRepo() {
  const ctx = useContext(RepoContext);
  if (!ctx) throw new Error("useRepo outside RepoProvider");
  return ctx;
}
