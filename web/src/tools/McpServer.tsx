import { useState } from "react";
import { CircleCheck, CircleX, Loader2, Lock, Plug, Play } from "lucide-react";
import { api, useApi } from "../lib/api";
import { CopyButton, ErrorBox, Loading, Panel } from "../components/ui";
import { useRepo } from "../lib/repo";
import { SITE } from "../site";

interface Config { node: string; script: string; repo: string; repoName: string }
interface SelfTest { ok: boolean; ms: number; tools: { name: string; title: string; description: string }[]; sample: { files: number; languages: string[]; technologies: string[] } }

type Client = "claude-code" | "cursor" | "vscode" | "claude-desktop";
const CLIENTS: { id: Client; name: string }[] = [
  { id: "claude-code", name: "Claude Code" },
  { id: "cursor", name: "Cursor" },
  { id: "vscode", name: "VS Code" },
  { id: "claude-desktop", name: "Claude Desktop" },
];

function snippet(client: Client, c: Config, pinned: boolean) {
  const args = [c.script, ...(pinned ? ["--repo", c.repo] : [])];
  const q = (s: string) => (/[\s"]/.test(s) ? JSON.stringify(s) : s);
  switch (client) {
    case "claude-code":
      return {
        where: pinned ? "Run in a terminal (any folder):" : "Run in a terminal inside the project folder:",
        code: `claude mcp add repomind -- ${[c.node, ...args].map(q).join(" ")}`,
      };
    case "cursor":
      return { where: pinned ? "Add to ~/.cursor/mcp.json (all projects) or .cursor/mcp.json in a project:" : "Add to .cursor/mcp.json in the project:", code: JSON.stringify({ mcpServers: { repomind: { command: c.node, args } } }, null, 2) };
    case "vscode":
      return { where: "Add to .vscode/mcp.json in the project (Copilot agent mode):", code: JSON.stringify({ servers: { repomind: { type: "stdio", command: c.node, args } } }, null, 2) };
    case "claude-desktop":
      return { where: "Settings → Developer → Edit Config, then add to claude_desktop_config.json:", code: JSON.stringify({ mcpServers: { [`repomind-${c.repoName}`]: { command: c.node, args: [c.script, "--repo", c.repo] } } }, null, 2) };
  }
}

export function McpServer() {
  const { mode } = useRepo();
  if (mode === "hosted") return <McpHostedNotice />;
  return <McpServerLocal />;
}

/** On the web version the MCP server can't run: it has to live next to the AI tool, on your computer. */
function McpHostedNotice() {
  const steps = [
    `git clone ${SITE.sourceCode || "https://github.com/beingsoham/RepoMind"} && cd RepoMind`,
    "npm install",
    "npm run dev   # then open http://localhost:5173 → Export → MCP Server",
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">MCP server</h1>
        <p className="mt-1 text-dim">Give Claude Code, Cursor or VS Code RepoMind's 26 read-only tools for your repository.</p>
      </div>
      <Panel title={<span className="flex items-center gap-1.5"><Lock size={14} /> Runs on your computer</span>}>
        <div className="space-y-3 p-4 text-sm text-dim">
          <p>AI coding tools start MCP servers on the same machine as your code, so this part of RepoMind can't run on the website. Install RepoMind locally (free, takes a minute) and the setup page there gives you a copy-paste command for your AI tool:</p>
          <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs text-ink">{steps.join("\n")}</pre>
          <p>Locally, RepoMind also works on private code, and nothing is uploaded.</p>
        </div>
      </Panel>
    </div>
  );
}

function McpServerLocal() {
  const config = useApi<Config>("/tools/mcp/config");
  const [client, setClient] = useState<Client>("claude-code");
  const [pinned, setPinned] = useState(true);
  const [test, setTest] = useState<SelfTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);

  const runTest = async () => {
    setTesting(true); setTestError(null);
    try { setTest(await api<SelfTest>("/tools/mcp/selftest", { method: "POST", body: "{}" })); }
    catch (e: any) { setTestError(e.message); }
    finally { setTesting(false); }
  };

  if (config.loading) return <Loading />;
  if (config.error) return <div className="p-6"><ErrorBox message={config.error} /></div>;
  const c = config.data!;
  const s = snippet(client, c, client === "claude-desktop" ? true : pinned);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">MCP server</h1>
        <p className="mt-1 text-dim">
          Give your AI coding assistant RepoMind's tools. It can then ask for the blast radius before an edit, find API routes, read
          the setup steps and more, with answers that come from real analysis, not guesses.
        </p>
      </div>

      <Panel title="1 · Test it" right={
        <button onClick={runTest} disabled={testing} className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-60">
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Test connection
        </button>
      }>
        <div className="p-4 text-sm">
          {testError ? <ErrorBox message={testError} /> : !test ? (
            <p className="text-dim">Starts the real MCP server for <b className="text-ink">{c.repoName}</b>, lists its tools and runs one query, exactly like your AI tool would.</p>
          ) : (
            <div className="flex items-start gap-2">
              {test.ok ? <CircleCheck size={18} className="mt-0.5 text-c-green" /> : <CircleX size={18} className="mt-0.5 text-c-rose" />}
              <div>
                <div className="font-semibold">{test.ok ? `Working: ${test.tools.length} tools, answered in ${test.ms} ms` : "The server started but the test query failed"}</div>
                <div className="text-dim">
                  repo_overview → {test.sample.files} files · {test.sample.languages.join(", ")}{test.sample.technologies.length > 0 && ` · ${test.sample.technologies.join(", ")}`}
                </div>
              </div>
            </div>
          )}
        </div>
      </Panel>

      <Panel title="2 · Connect your AI tool">
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex gap-1 rounded-xl border border-line bg-bg p-1">
              {CLIENTS.map((x) => (
                <button key={x.id} onClick={() => setClient(x.id)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${client === x.id ? "bg-ink text-bg" : "text-dim hover:text-ink"}`}>{x.name}</button>
              ))}
            </div>
            {client !== "claude-desktop" && (
              <div className="inline-flex gap-1 rounded-xl border border-line bg-bg p-1 text-xs">
                <button onClick={() => setPinned(true)} className={`rounded-lg px-2.5 py-1.5 ${pinned ? "bg-raised font-semibold text-ink" : "text-dim"}`}>Always {c.repoName}</button>
                <button onClick={() => setPinned(false)} className={`rounded-lg px-2.5 py-1.5 ${!pinned ? "bg-raised font-semibold text-ink" : "text-dim"}`}>Whichever project is open</button>
              </div>
            )}
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3 text-sm text-dim">
              <span>{s.where}</span>
              <CopyButton text={s.code} label="Copy" />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs leading-relaxed">{s.code}</pre>
            {!pinned && client !== "claude-desktop" && (
              <p className="mt-1.5 text-xs text-faint">Without --repo, RepoMind analyses the folder the tool starts it in. If your tool starts servers elsewhere, use “Always {c.repoName}”.</p>
            )}
          </div>
          <p className="text-xs text-faint">Then restart the tool (or reload MCP servers) and ask something like “what's the blast radius of changing src/auth.ts?”.</p>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title={<span className="flex items-center gap-1.5"><Plug size={14} /> Tools your AI gets {test && `(${test.tools.length})`}</span>}>
          {test ? (
            <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
              {test.tools.map((t) => (
                <li key={t.name} className="px-4 py-2">
                  <code className="font-mono text-xs font-semibold">{t.name}</code>
                  <p className="text-xs text-dim">{t.description}</p>
                </li>
              ))}
            </ul>
          ) : <p className="p-4 text-sm text-dim">Run the test above to list them.</p>}
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><Lock size={14} /> Safety</span>}>
          <ul className="space-y-2 p-4 text-sm text-dim">
            <li><b className="text-ink">Read-only.</b> No tool can write files, run commands or the repo's code.</li>
            <li><b className="text-ink">One repo.</b> Fixed when the server starts; the AI can't switch to other folders.</li>
            <li><b className="text-ink">Can't escape.</b> Paths outside the repo (incl. symlinks) are refused.</li>
            <li><b className="text-ink">No network.</b> Vulnerability checks use the offline database only.</li>
            <li><b className="text-ink">No secrets.</b> Secret scan results are always redacted.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
