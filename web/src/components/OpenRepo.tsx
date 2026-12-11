import { useState } from "react";
import { ArrowRight, FolderGit2, Loader2, History } from "lucide-react";
import { useRepo } from "../lib/repo";
import { useApi } from "../lib/api";
import { ErrorBox } from "./ui";

interface Recent { input: string; name: string; at: string }

const PRETTY: Record<string, string> = { "github.com": "GitHub", "gitlab.com": "GitLab", "codeberg.org": "Codeberg", "bitbucket.org": "Bitbucket" };
const hostNames = (hosts: string[]) => {
  const names = (hosts.length ? hosts : ["github.com", "gitlab.com"]).map((h) => PRETTY[h] ?? h);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0];
};

export function OpenRepo({ compact = false, glass = false, onOpened }: { compact?: boolean; glass?: boolean; onOpened?: () => void }) {
  const { open, repo, mode, gitHosts } = useRepo();
  const hosted = mode === "hosted";
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recent = useApi<Recent[]>(hosted ? null : "/recent", repo?.openedAt);

  const submit = async (value: string) => {
    setBusy(true);
    setError(null);
    try { await open(value); setInput(""); onOpened?.(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className={glass ? "w-full p-6 text-ink" : "hatch rounded-2xl border border-line bg-panel p-5"}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink"><FolderGit2 size={22} /></span>
        <div>
          <div className="text-lg font-bold tracking-tight">{repo ? "Open another repo" : "Open a repo"}</div>
          <div className="text-sm text-dim">{hosted ? `A link to a public repository on ${hostNames(gitHosts)}.` : "A folder on this computer, or a git URL to clone."}</div>
        </div>
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => { e.preventDefault(); if (input.trim()) submit(input); }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={hosted ? "https://github.com/owner/repo" : "~/Projects/my-app  or  https://github.com/user/repo"}
          className={`min-w-0 flex-1 rounded-lg border px-3 py-2.5 font-mono text-sm outline-none placeholder:text-faint focus:border-accent ${glass ? "border-white/15 bg-bg/70" : "border-line bg-bg"}`}
          spellCheck={false}
        />
        <button
          disabled={busy || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-60"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />} Open
        </button>
      </form>
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
      {!compact && !hosted && recent.data && recent.data.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs text-faint"><History size={12} /> Recent</div>
          <div className="flex flex-wrap gap-1.5">
            {recent.data.slice(0, 6).map((r) => (
              <button
                key={r.input}
                title={r.input}
                disabled={busy}
                onClick={() => submit(r.input)}
                className={`rounded-md border px-2 py-1 text-xs hover:bg-raised ${repo && r.name === repo.name ? "border-accent/50 text-accent" : "border-line text-dim hover:text-ink"}`}
              >
                {r.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={`mt-4 text-xs ${glass ? "text-ink/70" : "text-faint"}`}>{hosted ? "Public repos only. RepoMind reads the code, never runs it, and deletes its copy automatically." : "Nothing leaves this device. RepoMind only reads files, it never runs the repo's code."}</div>
    </div>
  );
}
