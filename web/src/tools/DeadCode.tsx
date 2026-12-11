import { useMemo, useState } from "react";
import { Link } from "react-router";
import { FileX, Info, PackageX, Unplug } from "lucide-react";
import { useApi, fmt } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Data {
  entries: number;
  analysedFiles: number;
  unusedFiles: { path: string; reason: "no-importers" | "dead-chain"; lines: number; importedBy: string[] }[];
  unusedExports: { file: string; name: string; line: number; kind: "value" | "type" }[];
  unusedDeps: { name: string; section: "dependencies" | "devDependencies"; manifest: string }[];
  notes: string[];
}

export function DeadCode() {
  const { data, error, loading } = useApi<Data>("/tools/deadcode");
  const [showTypes, setShowTypes] = useState(false);

  const exportsByFile = useMemo(() => {
    const m = new Map<string, Data["unusedExports"]>();
    for (const e of data?.unusedExports ?? []) {
      if (!showTypes && e.kind === "type") continue;
      m.set(e.file, [...(m.get(e.file) ?? []), e]);
    }
    return [...m.entries()];
  }, [data, showTypes]);

  if (loading) return <Loading label="Tracing what's reachable from your entry points…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const deadLines = data.unusedFiles.reduce((s, f) => s + f.lines, 0);
  const valueExports = data.unusedExports.filter((e) => e.kind === "value").length;
  const typeExports = data.unusedExports.length - valueExports;
  const uninstall = (section: "dependencies" | "devDependencies") => {
    const names = data.unusedDeps.filter((d) => d.section === section).map((d) => d.name);
    return names.length ? `npm uninstall ${names.join(" ")}` : null;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Dead code</h1>
        <p className="mt-1 text-dim">Files nothing reaches, exports nothing imports, and packages nothing uses. Double-check before deleting.</p>
      </div>

      {data.notes.map((n) => (
        <div key={n} className="flex items-start gap-2 rounded-xl border border-line bg-panel p-3 text-sm text-dim">
          <Info size={16} className="mt-0.5 shrink-0 text-c-blue" /> {n}
        </div>
      ))}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Unused files" value={data.unusedFiles.length} hint={`${fmt(deadLines)} lines`} />
        <Stat label="Unused exports" value={valueExports} hint={`+ ${typeExports} unused types`} />
        <Stat label="Unused packages" value={data.unusedDeps.length} />
        <Stat label="Entry points found" value={data.entries} hint={`of ${fmt(data.analysedFiles)} source files`} />
      </div>

      <Panel title={<span className="flex items-center gap-1.5"><FileX size={14} /> Unused files</span>}>
        {data.unusedFiles.length === 0 ? (
          <p className="p-4 text-sm text-dim">Every source file is reachable from an entry point.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.unusedFiles.map((f) => (
              <li key={f.path} className="flex items-center gap-3 px-4 py-2 hover:bg-raised">
                <div className="min-w-0 flex-1">
                  <Link to={fileLink(f.path)} className="block truncate font-mono text-xs hover:text-accent">{f.path}</Link>
                  {f.reason === "dead-chain" && (
                    <div className="truncate text-[11px] text-faint">only imported by: {f.importedBy.join(", ")}</div>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-faint">{fmt(f.lines)} lines</span>
                <Badge tone={f.reason === "no-importers" ? "warn" : "neutral"}>{f.reason === "no-importers" ? "nothing imports it" : "only used by dead code"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title={<span className="flex items-center gap-1.5"><Unplug size={14} /> Exports nothing imports</span>}
        right={
          <label className="flex items-center gap-2 text-xs text-dim">
            <input type="checkbox" checked={showTypes} onChange={(e) => setShowTypes(e.target.checked)} className="accent-[var(--color-accent)]" />
            include types & interfaces
          </label>
        }
      >
        {exportsByFile.length === 0 ? (
          <p className="p-4 text-sm text-dim">Every export is imported somewhere{showTypes ? "" : " (types hidden)"}.</p>
        ) : (
          <ul className="divide-y divide-line">
            {exportsByFile.map(([file, list]) => (
              <li key={file} className="px-4 py-2">
                <Link to={fileLink(file)} className="font-mono text-xs text-dim hover:text-accent">{file}</Link>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {list.map((e) => (
                    <Link key={`${e.name}-${e.line}`} to={fileLink(file, e.line)}
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] hover:border-accent ${e.kind === "type" ? "border-line text-faint" : "border-c-amber/40 bg-c-amber/10 text-c-amber"}`}>
                      {e.name}<span className="opacity-60">:{e.line}</span>
                    </Link>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-line px-4 py-2 text-[11px] text-faint">
          Often these are only used inside their own file: drop the <code>export</code> keyword instead of deleting them.
        </p>
      </Panel>

      <Panel title={<span className="flex items-center gap-1.5"><PackageX size={14} /> Unused packages</span>}>
        {data.unusedDeps.length === 0 ? (
          <p className="p-4 text-sm text-dim">Every package in package.json is referenced (build tools are ignored).</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {data.unusedDeps.map((d) => (
                <li key={`${d.manifest}-${d.name}`} className="flex items-center gap-3 px-4 py-2">
                  <code className="flex-1 font-mono text-xs">{d.name}</code>
                  <span className="font-mono text-[11px] text-faint">{d.manifest}</span>
                  <Badge>{d.section === "dependencies" ? "dependency" : "dev dependency"}</Badge>
                </li>
              ))}
            </ul>
            <div className="space-y-2 border-t border-line p-3">
              {(["dependencies", "devDependencies"] as const).map((s) => uninstall(s)).filter(Boolean).map((cmd) => (
                <div key={cmd} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg px-3 py-2">
                  <code className="truncate font-mono text-xs"><span className="select-none text-faint">$ </span>{cmd}</code>
                  <CopyButton text={cmd!} />
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>
      <p className="text-xs text-faint">
        Static analysis: anything loaded dynamically (plugins, reflection, string paths) can look unused. Entry points are detected from package.json,
        HTML, tests, configs, scripts and framework conventions.
      </p>
    </div>
  );
}
