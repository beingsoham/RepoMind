import { useEffect, useState } from "react";
import { Link } from "react-router";
import { BookOpen, Box, CircleCheck, Circle, Database, Download, FlaskConical, Globe, Package, Play, Settings2 } from "lucide-react";
import { useApi } from "../lib/api";
import { useRepo } from "../lib/repo";
import { CopyButton, ErrorBox, Loading } from "../components/ui";
import { fileLink } from "./Overview";

interface Step { file: string; line: number; title: string; description: string; kind: string }
interface Data { steps: Step[]; generatedFor: string; codetour: unknown }

const ICON: Record<string, typeof BookOpen> = { overview: BookOpen, manifest: Package, entry: Play, core: Box, api: Globe, data: Database, config: Settings2, test: FlaskConical };

export function CodebaseTour() {
  const { repo } = useRepo();
  const { data, error, loading } = useApi<Data>("/tools/tour");
  const storageKey = `repomind:tour:${repo?.root}`;
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => { try { setDone(JSON.parse(localStorage.getItem(storageKey) ?? "[]")); } catch { setDone([]); } }, [storageKey]);
  const toggle = (f: string) => {
    const next = done.includes(f) ? done.filter((x) => x !== f) : [...done, f];
    setDone(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };

  if (loading) return <Loading label="Planning a reading order…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const markdown = [`# Getting started with ${data.generatedFor}`, "", ...data.steps.map((s, i) => `${i + 1}. [ ] **${s.title}**: \`${s.file}:${s.line}\`. ${s.description}`)].join("\n");
  const downloadTour = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data.codetour, null, 2)], { type: "application/json" }));
    a.download = "getting-started.tour";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const progress = data.steps.length ? Math.round((data.steps.filter((s) => done.includes(s.file)).length / data.steps.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Codebase tour</h1>
        <p className="mt-1 text-dim">A reading order for your first hour in this repo: what it is, where it starts, and the code everything else depends on.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3">
        <div className="min-w-40 flex-1">
          <div className="text-sm"><b>{progress}%</b> <span className="text-dim">read</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-raised"><div className="h-1.5 rounded-full bg-accent transition-all" style={{ width: `${progress}%` }} /></div>
        </div>
        <CopyButton text={markdown} label="Copy as checklist" />
        <button onClick={downloadTour} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-dim hover:bg-raised hover:text-ink" title="Put it in .tours/ and open with the CodeTour extension in VS Code">
          <Download size={13} /> VS Code CodeTour
        </button>
      </div>

      <ol className="relative space-y-3 border-l border-line pl-6">
        {data.steps.map((s, i) => {
          const Icon = ICON[s.kind] ?? Box;
          const isDone = done.includes(s.file);
          return (
            <li key={s.file} className="relative">
              <span className={`absolute -left-[37px] flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold ${isDone ? "border-accent bg-accent text-accent-ink" : "border-line bg-panel text-dim"}`}>{i + 1}</span>
              <div className={`rounded-xl border bg-panel p-4 ${isDone ? "border-accent/40 opacity-70" : "border-line"}`}>
                <div className="flex items-start gap-3">
                  <Icon size={18} className="mt-0.5 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{s.title}</div>
                    <p className="mt-1 text-sm text-dim">{s.description}</p>
                    <Link to={fileLink(s.file, s.line)} className="mt-2 inline-block font-mono text-xs text-accent hover:underline">{s.file}:{s.line} →</Link>
                  </div>
                  <button onClick={() => toggle(s.file)} aria-label={isDone ? "Mark as unread" : "Mark as read"} className="shrink-0 text-dim hover:text-accent">
                    {isDone ? <CircleCheck size={20} className="text-accent" /> : <Circle size={20} />}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {data.steps.length === 0 && <p className="text-sm text-dim">Not enough structure to suggest a tour. Try the File Explorer.</p>}
    </div>
  );
}
