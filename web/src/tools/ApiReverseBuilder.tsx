// API Reverse Builder: a HAR capture in, an OpenAPI spec, TypeScript types and client, Postman collection, cURL and docs out.
// Everything runs in this browser tab: the file is read here and never uploaded.
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  CircleAlert, ChevronDown, ChevronRight, Download, FileJson, KeyRound, Lock, Play, RotateCcw, ShieldCheck, TriangleAlert, UploadCloud,
} from "lucide-react";
import { Badge, CopyButton, ErrorBox, Panel, Stat } from "../components/ui";
import { Method, PathText } from "./ApiRoutes";
import { buildModel, generateAll, hasSensitiveInputs, parseHar, sampleHar, schemaToTs } from "../lib/apispec";
import type { ApiModel, Endpoint, Har } from "../lib/apispec";

const MAX_FILE_MB = 150;

type TabId = "endpoints" | "openapi" | "types" | "client" | "postman" | "curl" | "docs";

function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s: string) => s.replace(/[^a-z0-9.-]+/gi, "-").replace(/^-+|-+$/g, "") || "api";

function CodeView({ text, file, mime, lines }: { text: string; file: string; mime: string; lines?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <span className="font-mono text-xs text-dim">{file} <span className="text-faint">· {text.split("\n").length.toLocaleString()} lines</span></span>
        <div className="flex items-center gap-2">
          {lines}
          <CopyButton text={text} />
          <button onClick={() => download(file, text, mime)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs text-dim hover:text-ink">
            <Download size={13} /> Download
          </button>
        </div>
      </div>
      <pre className="max-h-[62vh] overflow-auto p-4 font-mono text-xs leading-relaxed text-ink">{text}</pre>
    </div>
  );
}

function EndpointRow({ ep, model }: { ep: Endpoint; model: ApiModel }) {
  const [open, setOpen] = useState(false);
  const statuses = ep.responses.map((r) => r.status);
  const reqBody = ep.requestBodies.find((b) => b.schema);
  return (
    <div className={`overflow-hidden rounded-xl border bg-panel transition ${open ? "border-faint" : "border-line"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-3 px-4 py-2.5 text-left hover:bg-raised">
        <Method m={ep.method} />
        <PathText p={ep.path} className="min-w-0 flex-1 truncate text-[13px] font-semibold" />
        {ep.auth.length > 0 && <span title={`Uses ${ep.auth.join(", ")}`} className="text-c-amber"><KeyRound size={14} /></span>}
        <span className="flex gap-1">
          {statuses.map((s) => (
            <span key={s} className={`rounded px-1.5 font-mono text-[10.5px] font-bold ${s < 300 ? "bg-c-green/15 text-c-green" : s < 400 ? "bg-c-blue/15 text-c-blue" : "bg-c-rose/15 text-c-rose"}`}>{s}</span>
          ))}
        </span>
        <span className="w-14 text-right font-mono text-[11px] text-faint">{ep.calls}×</span>
        {open ? <ChevronDown size={15} className="text-faint" /> : <ChevronRight size={15} className="text-faint" />}
      </button>
      {open && (
        <div className="space-y-4 border-t border-line p-4 text-sm">
          <div className="font-mono text-xs text-dim">{ep.operationId}</div>
          {ep.params.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold text-faint">Parameters</div>
              <table className="w-full text-left text-xs">
                <tbody>
                  {ep.params.map((p) => (
                    <tr key={`${p.in}:${p.name}`} className="border-t border-line first:border-t-0">
                      <td className="py-1 pr-3 font-mono font-semibold">{p.name}</td>
                      <td className="py-1 pr-3 text-dim">{p.in}{p.required ? " · required" : ""}</td>
                      <td className="py-1 pr-3 font-mono text-c-cyan">{schemaToTs(p.schema)}</td>
                      <td className="py-1 font-mono text-faint">{p.example !== undefined ? String(p.example) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {reqBody?.schema && (
            <div>
              <div className="mb-1 text-xs font-semibold text-faint">Request body <span className="font-mono font-normal">{reqBody.mime}</span></div>
              <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs">{schemaToTs(reqBody.schema)}</pre>
            </div>
          )}
          {ep.responses.map((r) => {
            const b = r.bodies.find((x) => x.schema) ?? r.bodies[0];
            return (
              <div key={r.status}>
                <div className="mb-1 text-xs font-semibold text-faint">Response <span className="font-mono">{r.status}</span> {r.description} <span className="font-normal">· {r.calls}×</span></div>
                {b?.schema ? <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs">{schemaToTs(b.schema)}</pre>
                  : <div className="text-xs text-dim">{b ? `${b.mime} (no schema)` : "No body"}</div>}
                {b?.example !== undefined && model.examples === "redacted" && (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer text-xs text-faint hover:text-ink">Example (redacted)</summary>
                    <pre className="mt-1 max-h-60 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-xs">{JSON.stringify(b.example, null, 2)}</pre>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ApiReverseBuilder() {
  const [har, setHar] = useState<Har | null>(null);
  const [fileName, setFileName] = useState("");
  const [host, setHost] = useState<string | undefined>();
  const [examples, setExamples] = useState<"redacted" | "none">("redacted");
  const [includeAll, setIncludeAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<TabId>("endpoints");
  const [yamlMode, setYamlMode] = useState(true);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const model = useMemo(() => (har ? buildModel(har, { host, examples, includeAll }) : null), [har, host, examples, includeAll]);
  const out = useMemo(() => (model ? generateAll(model) : null), [model]);
  const sensitive = useMemo(() => (har ? hasSensitiveInputs(har) : false), [har]);

  const reset = () => { setHar(null); setFileName(""); setHost(undefined); setError(null); setTab("endpoints"); setIncludeAll(false); };

  const load = async (file: File) => {
    setError(null);
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`That file is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${MAX_FILE_MB} MB: capture fewer requests (filter to Fetch/XHR) and export again.`); return; }
    setLoading(true);
    try {
      const text = await file.text();
      await new Promise((r) => setTimeout(r, 20)); // let the spinner paint before the heavy parse
      setHar(parseHar(text));
      setFileName(file.name);
      setHost(undefined);
      setTab("endpoints");
    } catch (e: any) { setError(e.message ?? "Couldn't read that file."); }
    finally { setLoading(false); }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) void load(f); };

  const header = (
    <div>
      <h1 className="text-3xl font-extrabold tracking-tight">API Reverse Builder</h1>
      <p className="mt-1 text-dim">Turn a browser network capture (a HAR file) into an OpenAPI spec, TypeScript types and client, a Postman collection, cURL commands and docs.</p>
    </div>
  );

  if (!har || !model || !out) {
    return (
      <div className="mx-auto max-w-4xl space-y-5 p-6">
        {header}
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}
          onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          className={`flex cursor-pointer flex-col items-center gap-3 rounded-3xl border-2 border-dashed px-6 py-14 text-center transition ${drag ? "border-accent bg-accent/10" : "border-line bg-panel hover:border-faint"}`}>
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-c-violet text-[#141519] shadow-[inset_0_1px_0_rgb(255_255_255/.45)]"><UploadCloud size={26} strokeWidth={2.2} /></span>
          <div className="text-lg font-bold">{loading ? "Reading the capture…" : "Drop a .har file here"}</div>
          <div className="text-sm text-dim">or click to choose one</div>
          <input ref={input} type="file" accept=".har,.json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ""; }} />
        </div>
        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => { setHar(sampleHar()); setFileName("sample-bookshelf.har"); setHost(undefined); setError(null); }}
            className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-bg hover:opacity-90"><Play size={15} /> Try the sample capture</button>
          <span className="text-xs text-faint">A made-up bookshelf API, so you can see what comes out.</span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Panel title="How to get a HAR file">
            <ol className="list-decimal space-y-1.5 p-4 pl-9 text-sm text-dim">
              <li>Open the site or app in Chrome, Edge or Firefox and open <b className="text-ink">DevTools</b> (F12) → <b className="text-ink">Network</b>.</li>
              <li>Tick <b className="text-ink">Preserve log</b>, filter to <b className="text-ink">Fetch/XHR</b>, then use the app: log in, click around, create something.</li>
              <li>Right-click the request list → <b className="text-ink">Save all as HAR with content</b>.</li>
              <li>Drop the file here.</li>
            </ol>
          </Panel>
          <Panel title={<span className="flex items-center gap-1.5"><Lock size={14} /> Private by design</span>}>
            <ul className="list-disc space-y-1.5 p-4 pl-9 text-sm text-dim">
              <li>The file is read <b className="text-ink">in this browser tab</b>. Nothing is uploaded, and no network request is made.</li>
              <li>Tokens, cookies, passwords and keys are <b className="text-ink">never copied</b> into the output. Example values are redacted.</li>
              <li>Use it on APIs you own, public ones, or ones you have permission to study. Copying someone else's private API may break their terms.</li>
            </ul>
          </Panel>
        </div>
      </div>
    );
  }

  const ignored = model.stats.staticIgnored + model.stats.trackersIgnored + model.stats.otherIgnored;
  const tabs: [TabId, string][] = [
    ["endpoints", `Endpoints (${model.endpoints.length})`], ["openapi", "OpenAPI"], ["types", "TypeScript types"], ["client", "TypeScript client"],
    ["postman", "Postman"], ["curl", "cURL"], ["docs", "Docs"],
  ];
  const base = safeName(model.host);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[320px] flex-1">{header}</div>
        <button onClick={reset} className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm text-dim hover:text-ink"><RotateCcw size={14} /> Start over</button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line bg-panel px-4 py-3 text-sm">
        <span className="flex items-center gap-2 font-mono text-xs"><FileJson size={14} className="text-c-violet" /> {fileName}</span>
        {model.hosts.length > 1 && (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-faint">API host</span>
            {model.hosts.slice(0, 8).map((h) => (
              <button key={h.host} onClick={() => setHost(h.host)} className={`rounded-lg border px-2 py-0.5 font-mono text-xs ${h.host === model.host ? "border-ink bg-ink text-bg" : "border-line text-dim hover:text-ink"}`}>
                {h.host} <span className="opacity-60">{h.calls}</span>
              </button>
            ))}
          </span>
        )}
        <label className="flex items-center gap-1.5 text-xs text-dim"><input type="checkbox" checked={examples === "redacted"} onChange={(e) => setExamples(e.target.checked ? "redacted" : "none")} /> Include example values (redacted)</label>
        <label className="flex items-center gap-1.5 text-xs text-dim"><input type="checkbox" checked={includeAll} onChange={(e) => setIncludeAll(e.target.checked)} /> Include everything that isn't a static file</label>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Endpoints" value={model.endpoints.length} hint={`on ${model.host || "no host"}`} />
        <Stat label="Requests used" value={model.stats.apiCalls} hint={`of ${model.stats.entries} in the file`} />
        <Stat label="Ignored" value={ignored} hint={`${model.stats.staticIgnored} files, ${model.stats.trackersIgnored} trackers`} />
        <Stat label="Auth" value={Object.keys(model.securitySchemes).length || "none"} hint={Object.keys(model.securitySchemes).join(", ") || "no credentials seen"} />
      </div>

      {sensitive && (
        <div className="flex items-start gap-2 rounded-xl border border-c-green/40 bg-c-green/10 p-3 text-sm">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-c-green" />
          <span>This capture contains <b>Authorization headers or cookies</b>. They were <b>not</b> copied into any output below. Don't share the .har file itself.</span>
        </div>
      )}
      {model.warnings.map((w) => (
        <div key={w} className="flex items-start gap-2 rounded-xl border border-c-amber/40 bg-c-amber/10 p-3 text-sm"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-c-amber" /> {w}</div>
      ))}
      {examples === "redacted" && model.endpoints.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-faint"><CircleAlert size={12} /> Example values come from your capture with secrets and emails masked. Names and other personal data may remain: switch examples off before sharing a spec publicly.</p>
      )}

      <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-panel p-1">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 text-sm ${tab === id ? "bg-ink font-semibold text-bg" : "text-dim hover:text-ink"}`}>{label}</button>
        ))}
      </div>

      {tab === "endpoints" && (
        <div className="space-y-2">
          {model.endpoints.length === 0 && <p className="rounded-xl border border-line bg-panel p-6 text-sm text-dim">No endpoints found for this host.</p>}
          {model.endpoints.map((ep) => <EndpointRow key={`${ep.method} ${ep.path}`} ep={ep} model={model} />)}
          {model.graphql.length > 0 && (
            <Panel title="GraphQL operations (not part of the generated files)">
              {model.graphql.map((g) => (
                <div key={g.path} className="border-t border-line p-4 first:border-t-0">
                  <div className="mb-2 font-mono text-xs text-dim">POST {g.path}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.operations.map((o) => <Badge key={o.name} tone={o.kind === "mutation" ? "warn" : "neutral"}>{o.kind} {o.name} · {o.calls}×</Badge>)}
                  </div>
                </div>
              ))}
            </Panel>
          )}
        </div>
      )}
      {tab === "openapi" && (
        <CodeView text={yamlMode ? out.openapiYaml : out.openapiJson} file={`${base}.openapi.${yamlMode ? "yaml" : "json"}`} mime={yamlMode ? "text/yaml" : "application/json"}
          lines={<div className="flex rounded-lg border border-line p-0.5 text-xs">
            {[["YAML", true], ["JSON", false]].map(([l, v]) => <button key={String(l)} onClick={() => setYamlMode(v as boolean)} className={`rounded-md px-2 py-0.5 ${yamlMode === v ? "bg-ink font-semibold text-bg" : "text-dim"}`}>{l as string}</button>)}
          </div>} />
      )}
      {tab === "types" && <CodeView text={out.types} file={`${base}.types.ts`} mime="text/plain" />}
      {tab === "client" && <CodeView text={out.client} file={`${base}.client.ts`} mime="text/plain" />}
      {tab === "postman" && <CodeView text={out.postman} file={`${base}.postman_collection.json`} mime="application/json" />}
      {tab === "curl" && <CodeView text={out.curl} file={`${base}.curl.sh`} mime="text/x-shellscript" />}
      {tab === "docs" && <CodeView text={out.markdown} file={`${base}.api.md`} mime="text/markdown" />}
    </div>
  );
}
