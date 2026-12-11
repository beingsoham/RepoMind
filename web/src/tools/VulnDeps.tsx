import { useCallback, useEffect, useState } from "react";
import { Bug, CloudDownload, ExternalLink, Globe, ShieldCheck, WifiOff } from "lucide-react";
import { api, useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { useRepo } from "../lib/repo";

type Mode = "offline" | "download" | "online";
type Severity = "critical" | "high" | "medium" | "low" | "unknown";
interface Group { id: string; aliases: string[]; summary: string; severity: Severity; score: number | null; fixedIn: string | null; url: string }
interface Pkg { name: string; version: string; ecosystem: string; source: string; vulns: Group[]; fix: string | null }
interface Result { mode: "offline" | "online"; needsDownload: boolean; packagesScanned: number; packages: Pkg[]; counts: Record<Severity, number> }
interface Status { installed: boolean; dbPresent: boolean; installHint: string }

const SEV: Record<Severity, { label: string; color: string }> = {
  critical: { label: "Critical", color: "var(--color-c-rose)" },
  high: { label: "High", color: "var(--color-c-orange)" },
  medium: { label: "Medium", color: "var(--color-c-amber)" },
  low: { label: "Low", color: "var(--color-c-blue)" },
  unknown: { label: "Unrated", color: "var(--color-c-slate)" },
};

function SevBadge({ s }: { s: Severity }) {
  return <span className="inline-block w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center text-[11px] font-bold" style={{ color: SEV[s].color, background: `color-mix(in oklab, ${SEV[s].color} 14%, transparent)` }}>{SEV[s].label}</span>;
}

export function VulnDeps() {
  const hosted = useRepo().mode === "hosted";
  const status = useApi<Status>("/tools/vulns/status");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = useCallback(async (mode: Mode) => {
    setBusy(mode); setError(null);
    try { setResult(await api<Result>("/tools/vulns/scan", { method: "POST", body: JSON.stringify({ mode }) })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(null); }
  }, []);

  // Offline scans never touch the network, so it's safe to run one automatically.
  useEffect(() => { if (status.data?.installed) scan("offline"); }, [status.data?.installed, scan]);

  if (status.loading) return <Loading label="Checking for osv-scanner…" />;
  if (status.error) return <div className="p-6"><ErrorBox message={status.error} /></div>;

  const header = (
    <div>
      <h1 className="text-3xl font-extrabold tracking-tight">Vulnerable dependencies</h1>
      <p className="mt-1 text-dim">Known security advisories for the exact package versions in your lockfiles, from the OSV database.</p>
    </div>
  );

  if (!status.data?.installed) {
    return (
      <div className="mx-auto max-w-4xl space-y-5 p-6">
        {header}
        <Panel title="osv-scanner is needed">
          <div className="space-y-2 p-4 text-sm text-dim">
            <p>Install Google's open-source scanner (Apache-2.0), then reload this page:</p>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-2">
              <code className="font-mono text-xs text-ink">{status.data?.installHint}</code><CopyButton text={status.data?.installHint ?? ""} />
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  const total = result ? Object.values(result.counts).reduce((s, n) => s + n, 0) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      {header}

      {busy && <Loading label={busy === "download" ? "Downloading the vulnerability database and scanning… (first time can take a minute)" : busy === "online" ? "Asking osv.dev…" : "Scanning lockfiles offline…"} />}
      {error && <ErrorBox message={error} />}

      {!busy && result?.needsDownload && hosted && (
        <Panel title={<span className="flex items-center gap-1.5"><WifiOff size={14} /> Not available right now</span>}>
          <p className="p-4 text-sm text-dim">This server's vulnerability database isn't set up yet. Run RepoMind on your own computer to check dependencies (it also works on private code).</p>
        </Panel>
      )}

      {!busy && result?.needsDownload && !hosted && (
        <Panel title={<span className="flex items-center gap-1.5"><WifiOff size={14} /> No offline database yet</span>}>
          <div className="space-y-4 p-4 text-sm">
            <p className="text-dim">RepoMind checks for vulnerabilities offline, so nothing about your project leaves this computer. That needs a one-time download of the public OSV database for your package ecosystems.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <button onClick={() => scan("download")} className="rounded-xl border border-accent/50 bg-accent/10 p-4 text-left hover:bg-accent/15">
                <div className="flex items-center gap-2 font-semibold"><CloudDownload size={16} className="text-accent" /> Download database & scan</div>
                <p className="mt-1 text-xs text-dim">Recommended. Downloads public advisory data (tens of MB per ecosystem). Only the ecosystem names (e.g. npm) are revealed.</p>
              </button>
              <button onClick={() => scan("online")} className="rounded-xl border border-line p-4 text-left hover:bg-raised">
                <div className="flex items-center gap-2 font-semibold"><Globe size={16} /> Scan online instead</div>
                <p className="mt-1 text-xs text-dim">No download. Sends your <b>package names and versions</b> (not your code) to osv.dev, run by Google.</p>
              </button>
            </div>
          </div>
        </Panel>
      )}

      {!busy && result && !result.needsDownload && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Vulnerable packages" value={result.packages.length} hint={`of ${result.packagesScanned} scanned`} />
            <Stat label="Advisories" value={total} />
            <Stat label="Critical + high" value={result.counts.critical + result.counts.high} />
            <Stat label="Checked" value={result.mode === "offline" ? "Offline" : "Online"} hint={result.mode === "offline" ? "local OSV database" : "via osv.dev"} />
          </div>

          {result.packages.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-c-green/40 bg-c-green/10 p-5 text-sm">
              <ShieldCheck size={20} className="text-c-green" /> No known vulnerabilities in {result.packagesScanned} locked packages.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SEV) as Severity[]).filter((s) => result.counts[s]).map((s) => (
                  <span key={s} className="rounded-lg border border-line bg-panel px-2.5 py-1 text-sm"><b style={{ color: SEV[s].color }}>{result.counts[s]}</b> {SEV[s].label.toLowerCase()}</span>
                ))}
              </div>
              {result.packages.map((p) => (
                <Panel key={`${p.source}:${p.name}@${p.version}`}
                  title={<span className="flex items-center gap-2"><Bug size={14} className="text-c-rose" /><span className="font-mono">{p.name}@{p.version}</span><span className="text-xs font-normal text-faint">{p.ecosystem} · {p.source}</span></span>}
                  right={p.fix ? <Badge tone="ok">upgrade to ≥ {p.fix}</Badge> : <Badge tone="warn">no full fix yet</Badge>}>
                  <ul className="divide-y divide-line">
                    {p.vulns.map((v) => (
                      <li key={v.id} className="flex items-start gap-3 px-4 py-2">
                        <SevBadge s={v.severity} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm">{v.summary}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 font-mono text-[11px] text-faint">
                            <a href={v.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-accent">{v.id} <ExternalLink size={10} /></a>
                            {v.aliases.slice(0, 2).map((a) => <span key={a}>{a}</span>)}
                            {v.score !== null && <span>CVSS {v.score}</span>}
                            {v.fixedIn && <span>fixed in {v.fixedIn}</span>}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ))}
            </>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs text-faint">
            <span>Powered by osv-scanner (call analysis off, so no build scripts run).</span>
            {!hosted && (result.mode === "offline"
              ? <button onClick={() => scan("download")} className="text-accent hover:underline">Refresh database</button>
              : <button onClick={() => scan("offline")} className="text-accent hover:underline">Re-scan offline</button>)}
          </div>
        </>
      )}
    </div>
  );
}
