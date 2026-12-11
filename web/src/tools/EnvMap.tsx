import { useState } from "react";
import { Link } from "react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Var { name: string; uses: { file: string; line: number }[]; documented: boolean; provided: boolean }
interface Data { variables: Var[]; exampleFiles: string[]; hasDotEnv: boolean; usesDotenv: boolean; missingFromExample: string[]; documentedButUnused: string[] }

export function EnvMap() {
  const { data, error, loading } = useApi<Data>("/tools/env");
  const [open, setOpen] = useState<string | null>(null);
  if (loading) return <Loading label="Scanning for environment variables…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const config = data.variables.filter((v) => !v.provided);
  const exampleSnippet = data.missingFromExample.map((n) => `${n}=`).join("\n");

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Variables read by the code" value={config.length} hint={`+ ${data.variables.length - config.length} provided by OS / tooling`} />
        <Stat label="Missing from .env example" value={data.missingFromExample.length} hint={data.exampleFiles.length ? data.exampleFiles.join(", ") : "no .env example file"} />
        <Stat label="Documented but unused" value={data.documentedButUnused.length} hint="in the example, never read" />
      </div>

      {data.missingFromExample.length > 0 && (
        <Panel
          title={data.usesDotenv ? "Add these to your .env example" : "Undocumented variables (read from the shell; no .env loader found)"}
          right={<CopyButton text={exampleSnippet} label="Copy" />}
        >
          <pre className="max-h-48 overflow-auto p-4 font-mono text-[13px] text-dim">{exampleSnippet}</pre>
        </Panel>
      )}

      <Panel title="All variables" right={<span className="text-xs text-faint">click a row to see where it is read</span>}>
        {data.variables.length === 0 ? (
          <p className="p-4 text-sm text-dim">This repo doesn't read any environment variables.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.variables.map((v) => (
              <li key={v.name}>
                <button onClick={() => setOpen(open === v.name ? null : v.name)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised">
                  {open === v.name ? <ChevronDown size={14} className="text-faint" /> : <ChevronRight size={14} className="text-faint" />}
                  <code className="flex-1 font-mono text-[13px]">{v.name}</code>
                  <span className="text-xs text-faint">{v.uses.length} use{v.uses.length > 1 ? "s" : ""}</span>
                  {v.provided ? <Badge>system</Badge> : v.documented ? <Badge tone="ok">documented</Badge> : <Badge tone="warn">undocumented</Badge>}
                </button>
                {open === v.name && (
                  <ul className="pb-2 pl-11">
                    {v.uses.map((u) => (
                      <li key={`${u.file}:${u.line}`}>
                        <Link to={fileLink(u.file, u.line)} className="font-mono text-xs text-dim hover:text-accent">{u.file}:{u.line}</Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {data.documentedButUnused.length > 0 && (
        <Panel title="In the example file but never read">
          <div className="flex flex-wrap gap-1.5 p-4">{data.documentedButUnused.map((n) => <Badge key={n}>{n}</Badge>)}</div>
        </Panel>
      )}
    </div>
  );
}
