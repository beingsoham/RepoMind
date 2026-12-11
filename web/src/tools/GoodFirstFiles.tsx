import { useState } from "react";
import { Link } from "react-router";
import { CircleAlert, CircleCheck, ListTodo, Sprout } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, ErrorBox, Loading, Panel } from "../components/ui";
import { fileLink } from "./Overview";

interface FirstFile { path: string; score: number; lines: number; dependents: number; tests: string[]; commits: number; todos: number; reasons: string[]; cautions: string[] }
interface Todo { file: string; line: number; tag: string; text: string }
interface Data { files: FirstFile[]; todos: Todo[]; totalTodos: number; considered: number }

const TAG_TONE: Record<string, "fail" | "warn" | "neutral"> = { FIXME: "fail", HACK: "warn", XXX: "warn", TODO: "neutral" };

export function GoodFirstFiles() {
  const { data, error, loading } = useApi<Data>("/tools/first-files");
  const [showAllTodos, setShowAllTodos] = useState(false);
  if (loading) return <Loading label="Looking for safe places to start…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;
  const todos = showAllTodos ? data.todos : data.todos.slice(0, 15);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Good first files</h1>
        <p className="mt-1 text-dim">Small, tested, stable files that few others depend on: a safe place to make your first change.</p>
      </div>

      <Panel title={<span className="flex items-center gap-1.5"><Sprout size={14} className="text-c-lime" /> Best places to start</span>} right={<span className="text-xs text-faint">from {data.considered} candidate files</span>}>
        {data.files.length === 0 ? <p className="p-4 text-sm text-dim">No suitable files found.</p> : (
          <ul className="divide-y divide-line">
            {data.files.slice(0, 15).map((f, i) => (
              <li key={f.path} className="flex gap-4 px-4 py-3">
                <div className="flex w-10 shrink-0 flex-col items-center">
                  <span className="text-lg font-extrabold" style={{ color: f.score >= 75 ? "var(--color-c-green)" : f.score >= 50 ? "var(--color-c-amber)" : "var(--color-faint)" }}>{f.score}</span>
                  <span className="text-[10px] text-faint">#{i + 1}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <Link to={fileLink(f.path)} className="font-mono text-sm font-semibold hover:text-accent">{f.path}</Link>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {f.reasons.map((r) => <span key={r} className="inline-flex items-center gap-1 text-dim"><CircleCheck size={12} className="text-c-green" />{r}</span>)}
                    {f.cautions.map((r) => <span key={r} className="inline-flex items-center gap-1 text-dim"><CircleAlert size={12} className="text-c-amber" />{r}</span>)}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-[11px]">
                    <Link to={`/tools/blast-radius?file=${encodeURIComponent(f.path)}`} className="text-accent hover:underline">Blast radius</Link>
                    {f.tests[0] && <Link to={fileLink(f.tests[0])} className="text-accent hover:underline">Open its test</Link>}
                    <Link to={`/tools/ownership?file=${encodeURIComponent(f.path)}`} className="text-accent hover:underline">Who to ask</Link>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={<span className="flex items-center gap-1.5"><ListTodo size={14} /> TODO and FIXME notes ({data.totalTodos})</span>} right={<span className="text-xs text-faint">small tasks the authors left behind</span>}>
        {data.todos.length === 0 ? <p className="p-4 text-sm text-dim">No TODO or FIXME notes in the code.</p> : (
          <>
            <ul className="divide-y divide-line">
              {todos.map((t) => (
                <li key={`${t.file}:${t.line}`} className="flex items-start gap-3 px-4 py-2">
                  <Badge tone={TAG_TONE[t.tag] ?? "neutral"}>{t.tag}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{t.text || <span className="text-faint">(no description)</span>}</div>
                    <Link to={fileLink(t.file, t.line)} className="font-mono text-[11px] text-dim hover:text-accent">{t.file}:{t.line}</Link>
                  </div>
                </li>
              ))}
            </ul>
            {data.todos.length > 15 && (
              <button onClick={() => setShowAllTodos(!showAllTodos)} className="w-full border-t border-line py-2 text-xs text-accent hover:bg-raised">
                {showAllTodos ? "Show fewer" : `Show all ${data.todos.length}`}
              </button>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}
