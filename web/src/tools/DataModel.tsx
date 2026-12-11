import { useState } from "react";
import { Link } from "react-router";
import { Database, KeyRound, Link2, Search } from "lucide-react";
import { useApi } from "../lib/api";
import { Badge, CopyButton, ErrorBox, Loading, Panel, Stat } from "../components/ui";
import { fileLink } from "./Overview";

interface Field { name: string; type: string; pk?: boolean; unique?: boolean; nullable?: boolean; ref?: string; list?: boolean }
interface Entity { name: string; source: string; file: string; line: number; fields: Field[] }
interface Relation { from: string; to: string; field: string; kind: string }
interface Data { entities: Entity[]; relations: Relation[]; mermaid: string; sources: string[] }

const KIND_LABEL: Record<string, string> = { "many-to-one": "many → one", "one-to-one": "one → one", "many-to-many": "many ↔ many", "one-to-many": "one → many" };

export function DataModel() {
  const { data, error, loading } = useApi<Data>("/tools/datamodel");
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState<string | null>(null);

  if (loading) return <Loading label="Reading schemas and models…" />;
  if (error) return <div className="p-6"><ErrorBox message={error} /></div>;
  if (!data) return null;

  const needle = q.trim().toLowerCase();
  const shown = data.entities.filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.fields.some((f) => f.name.toLowerCase().includes(needle)));
  const connected = (name: string) => data.relations.filter((r) => r.from === name || r.to === name);
  const jump = (name: string) => { setFocus(name); document.getElementById(`entity-${name}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Data model</h1>
          <p className="mt-1 text-dim">Tables, models and how they relate, read from Prisma, SQL, Django, SQLAlchemy, Mongoose, TypeORM and Drizzle definitions.</p>
        </div>
        {data.entities.length > 0 && <CopyButton text={data.mermaid} label="Copy ER diagram (Mermaid)" />}
      </div>

      {data.entities.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border border-line bg-panel p-5 text-sm text-dim">
          <Database size={18} className="mt-0.5 text-c-blue" />
          No schema definitions found. RepoMind looks for <code>schema.prisma</code>, <code>.sql</code> CREATE TABLE statements, Django and SQLAlchemy models, Mongoose schemas, TypeORM entities and Drizzle tables.
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Entities" value={data.entities.length} hint={data.sources.join(", ")} />
            <Stat label="Relations" value={data.relations.length} />
            <Stat label="Fields" value={data.entities.reduce((s, e) => s + e.fields.length, 0)} />
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 focus-within:border-accent">
            <Search size={15} className="text-dim" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by entity or field name…" className="h-10 flex-1 bg-transparent text-sm outline-none" />
          </label>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((e) => {
              const rel = connected(e.name);
              return (
                <div key={`${e.source}:${e.name}`} id={`entity-${e.name}`}
                  className={`overflow-hidden rounded-xl border bg-panel transition ${focus === e.name ? "border-accent ring-2 ring-accent/30" : "border-line"}`}>
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-raised px-3 py-2">
                    <span className="font-mono text-sm font-bold">{e.name}</span>
                    <Badge>{e.source}</Badge>
                  </div>
                  <ul className="divide-y divide-line">
                    {e.fields.slice(0, 30).map((f) => (
                      <li key={f.name} className="flex items-center gap-2 px-3 py-1 text-xs">
                        {f.pk ? <KeyRound size={12} className="text-c-amber" /> : f.ref ? <Link2 size={12} className="text-c-blue" /> : <span className="w-3" />}
                        <span className="font-mono">{f.name}</span>
                        {f.ref ? (
                          <button onClick={() => jump(f.ref!)} className="ml-auto font-mono text-c-blue hover:underline">→ {f.ref}{f.list ? "[]" : ""}</button>
                        ) : (
                          <span className="ml-auto font-mono text-faint">{f.type}{f.list ? "[]" : ""}{f.nullable && !f.pk ? "?" : ""}</span>
                        )}
                        {f.unique && !f.pk && <span className="text-[9px] text-c-violet">UNIQUE</span>}
                      </li>
                    ))}
                    {e.fields.length > 30 && <li className="px-3 py-1 text-[11px] text-faint">+{e.fields.length - 30} more fields</li>}
                  </ul>
                  <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-[11px] text-faint">
                    <span>{rel.length} relation{rel.length === 1 ? "" : "s"}</span>
                    <Link to={fileLink(e.file, e.line)} className="truncate font-mono hover:text-accent">{e.file}:{e.line}</Link>
                  </div>
                </div>
              );
            })}
          </div>

          {data.relations.length > 0 && (
            <Panel title="Relations">
              <ul className="divide-y divide-line">
                {data.relations.map((r, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 px-4 py-1.5 font-mono text-xs">
                    <button onClick={() => jump(r.from)} className="font-semibold hover:text-accent">{r.from}</button>
                    <span className="text-faint">.{r.field}</span>
                    <span className="rounded bg-raised px-1.5 py-0.5 font-sans text-[10px] text-dim">{KIND_LABEL[r.kind] ?? r.kind}</span>
                    <button onClick={() => jump(r.to)} className="font-semibold hover:text-accent">{r.to}</button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
