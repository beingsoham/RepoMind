// Data Model: entities, fields and relations from schema definitions, plus an ER diagram (Mermaid).
// Supports Prisma, SQL CREATE TABLE, Django, SQLAlchemy, Mongoose, TypeORM and Drizzle. Static parsing only.
import { LRU } from "../lru.ts";
import { getRepo, readText } from "../repo.ts";
import { stripComments } from "./graph.ts";

export interface Field { name: string; type: string; pk?: boolean; unique?: boolean; nullable?: boolean; ref?: string; list?: boolean }
export interface Entity { name: string; source: string; file: string; line: number; fields: Field[] }
export interface Relation { from: string; to: string; field: string; kind: "many-to-one" | "one-to-one" | "many-to-many" | "one-to-many" }

const lineAt = (src: string, i: number) => src.slice(0, i).split("\n").length;
const unquote = (s: string) => s.replace(/^[`"'[]|[`"'\]]$/g, "").split(".").pop()!;

/** Text between the brace/paren at `open` and its match. */
function block(src: string, open: number) {
  const o = src[open], c = o === "{" ? "}" : o === "(" ? ")" : "]";
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") { const end = src.indexOf(ch, i + 1); if (end > 0) { i = end; continue; } }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

function prisma(file: string, src: string): Entity[] {
  const out: Entity[] = [];
  for (const m of src.matchAll(/^\s*model\s+(\w+)\s*\{/gm)) {
    const body = block(src, m.index! + m[0].length - 1);
    const fields: Field[] = [];
    for (const line of body.split("\n")) {
      const f = line.trim().match(/^(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/);
      if (!f || f[1].startsWith("@@")) continue;
      fields.push({ name: f[1], type: f[2], list: Boolean(f[3]), nullable: Boolean(f[4]), pk: /@id\b/.test(f[5]), unique: /@unique\b/.test(f[5]), ref: /@relation/.test(f[5]) || /^[A-Z]/.test(f[2]) ? f[2] : undefined });
    }
    out.push({ name: m[1], source: "Prisma", file, line: lineAt(src, m.index!), fields });
  }
  return out;
}

function sql(file: string, src: string): Entity[] {
  const out: Entity[] = [];
  for (const m of src.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([`"[\]\w.]+)\s*\(/gi)) {
    const body = block(src, m.index! + m[0].length - 1);
    const fields: Field[] = [];
    const pks = new Set<string>();
    // Split on top-level commas only.
    const parts: string[] = []; let depth = 0, cur = "";
    for (const ch of body) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch; }
    parts.push(cur);
    for (const raw of parts.map((p) => p.trim()).filter(Boolean)) {
      const pk = raw.match(/^(?:constraint\s+\S+\s+)?primary\s+key\s*\(([^)]+)\)/i);
      if (pk) { pk[1].split(",").forEach((c) => pks.add(unquote(c.trim()))); continue; }
      const fk = raw.match(/^(?:constraint\s+\S+\s+)?foreign\s+key\s*\(([^)]+)\)\s*references\s+([`"[\]\w.]+)/i);
      if (fk) { const col = fields.find((f) => f.name === unquote(fk[1].trim())); if (col) col.ref = unquote(fk[2]); continue; }
      if (/^(unique|check|index|key|constraint)\b/i.test(raw)) continue;
      const col = raw.match(/^([`"[\]\w]+)\s+([\w]+(?:\s*\([^)]*\))?)(.*)$/s);
      if (!col) continue;
      const rest = col[3];
      fields.push({
        name: unquote(col[1]), type: col[2].replace(/\s+/g, ""), pk: /primary\s+key/i.test(rest), unique: /\bunique\b/i.test(rest),
        nullable: !/not\s+null|primary\s+key/i.test(rest), ref: rest.match(/references\s+([`"[\]\w.]+)/i) ? unquote(rest.match(/references\s+([`"[\]\w.]+)/i)![1]) : undefined,
      });
    }
    for (const f of fields) if (pks.has(f.name)) f.pk = true;
    out.push({ name: unquote(m[1]), source: "SQL", file, line: lineAt(src, m.index!), fields });
  }
  // ALTER TABLE x ADD [CONSTRAINT n] FOREIGN KEY (col) REFERENCES y
  for (const m of src.matchAll(/alter\s+table\s+(?:only\s+)?([`"[\]\w.]+)[\s\S]*?foreign\s+key\s*\(([^)]+)\)\s*references\s+([`"[\]\w.]+)/gi)) {
    const e = out.find((x) => x.name === unquote(m[1]));
    const f = e?.fields.find((x) => x.name === unquote(m[2].trim()));
    if (f) f.ref = unquote(m[3]);
  }
  return out;
}

function django(file: string, src: string): Entity[] {
  const out: Entity[] = [];
  const classes = [...src.matchAll(/^class\s+(\w+)\s*\(([^)]*models\.Model[^)]*|[^)]*Model)\)\s*:/gm)];
  classes.forEach((c, i) => {
    const body = src.slice(c.index!, classes[i + 1]?.index ?? src.length);
    const fields: Field[] = [];
    for (const f of body.matchAll(/^\s{4}(\w+)\s*=\s*models\.(\w+)\(([^)]*)/gm)) {
      const target = f[3].match(/^\s*["']?([\w.]+)["']?/)?.[1]?.split(".").pop();
      const rel = /ForeignKey|OneToOneField|ManyToManyField/.test(f[2]);
      fields.push({ name: f[1], type: f[2].replace(/Field$/, ""), ref: rel ? (target === "self" ? c[1] : target) : undefined, list: f[2] === "ManyToManyField", unique: /unique\s*=\s*True/.test(f[3]) || f[2] === "OneToOneField", pk: /primary_key\s*=\s*True/.test(f[3]), nullable: /null\s*=\s*True/.test(f[3]) });
    }
    if (fields.length) out.push({ name: c[1], source: "Django", file, line: lineAt(src, c.index!), fields: [{ name: "id", type: "Auto", pk: true }, ...fields.filter((f) => !f.pk)] });
  });
  return out;
}

function sqlalchemy(file: string, src: string): Entity[] {
  if (!/sqlalchemy|mapped_column|Column\(/.test(src)) return [];
  const out: Entity[] = [];
  const classes = [...src.matchAll(/^class\s+(\w+)\s*\(([^)]*)\)\s*:/gm)];
  classes.forEach((c, i) => {
    const body = src.slice(c.index!, classes[i + 1]?.index ?? src.length);
    if (!/__tablename__|Column\(|mapped_column\(/.test(body)) return;
    const table = body.match(/__tablename__\s*=\s*["'](\w+)["']/)?.[1];
    const fields: Field[] = [];
    for (const f of body.matchAll(/^\s{4}(\w+)\s*(?::\s*Mapped\[([^\]]+(?:\])?)\])?\s*=\s*(?:\w+\.)?(Column|mapped_column|relationship)\(([^\n]*)/gm)) {
      if (f[3] === "relationship") continue;
      const fk = f[4].match(/ForeignKey\(\s*["']([\w]+)\.\w+["']/)?.[1];
      const type = f[4].match(/^\s*(\w+)/)?.[1] ?? f[2]?.replace(/Optional\[|\]/g, "") ?? "?";
      fields.push({ name: f[1], type: type === "ForeignKey" ? "FK" : type, pk: /primary_key\s*=\s*True/.test(f[4]), unique: /unique\s*=\s*True/.test(f[4]), nullable: /nullable\s*=\s*True|Optional\[/.test(f[0]), ref: fk ? `@table:${fk}` : undefined });
    }
    if (fields.length) out.push({ name: c[1], source: "SQLAlchemy", file, line: lineAt(src, c.index!), fields: table ? fields.map((f) => ({ ...f })) : fields, ...(table ? { table } : {}) } as Entity & { table?: string });
  });
  return out;
}

function mongoose(file: string, src: string): Entity[] {
  if (!/mongoose|Schema\(/.test(src)) return [];
  const out: Entity[] = [];
  const names = new Map<string, string>(); // schema var → model name
  for (const m of src.matchAll(/model\s*(?:<[^>]*>)?\(\s*["'](\w+)["']\s*,\s*(\w+)/g)) names.set(m[2], m[1]);
  for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*new\s+(?:mongoose\.)?Schema\s*(?:<[^>]*>)?\(\s*\{/g)) {
    const body = block(src, m.index! + m[0].length - 1);
    const fields: Field[] = [];
    // Top-level keys only: walk with depth tracking.
    let depth = 0, keyStart = 0;
    for (let i = 0; i <= body.length; i++) {
      const ch = body[i];
      if (ch === "{" || ch === "[" || ch === "(") depth++;
      else if (ch === "}" || ch === "]" || ch === ")") depth--;
      if ((ch === "," && depth === 0) || i === body.length) {
        const part = body.slice(keyStart, i).trim();
        keyStart = i + 1;
        const k = part.match(/^["']?(\w+)["']?\s*:\s*([\s\S]*)$/);
        if (!k) continue;
        const v = k[2];
        const ref = v.match(/ref\s*:\s*["'](\w+)["']/)?.[1];
        const type = v.match(/type\s*:\s*\[?\s*([\w.]+)/)?.[1] ?? v.match(/^\[?\s*([\w.]+)/)?.[1] ?? "Mixed";
        fields.push({ name: k[1], type: type.split(".").pop()!, ref, list: v.trim().startsWith("["), unique: /unique\s*:\s*true/.test(v), nullable: !/required\s*:\s*true/.test(v) });
      }
    }
    out.push({ name: names.get(m[1]) ?? m[1].replace(/Schema$/i, "").replace(/^\w/, (c) => c.toUpperCase()), source: "Mongoose", file, line: lineAt(src, m.index!), fields: [{ name: "_id", type: "ObjectId", pk: true }, ...fields] });
  }
  return out;
}

function typeorm(file: string, src: string): Entity[] {
  if (!/@Entity\s*\(/.test(src)) return [];
  const out: Entity[] = [];
  for (const m of src.matchAll(/@Entity\s*\([^)]*\)\s*(?:@\w+\([^)]*\)\s*)*export\s+class\s+(\w+)[^{]*\{/g)) {
    const body = block(src, m.index! + m[0].length - 1);
    const fields: Field[] = [];
    for (const f of body.matchAll(/@(PrimaryGeneratedColumn|PrimaryColumn|Column|CreateDateColumn|UpdateDateColumn|ManyToOne|OneToMany|ManyToMany|OneToOne)\s*\(([^)]*(?:\([^)]*\)[^)]*)*)\)\s*(?:@\w+\([^)]*\)\s*)*(\w+)\s*[!?]?\s*:\s*([\w[\]<>]+)/g)) {
      const rel = /To(One|Many)$/.test(f[1]);
      const target = rel ? f[2].match(/=>\s*(\w+)/)?.[1] : undefined;
      fields.push({ name: f[3], type: rel ? f[1] : f[4], pk: f[1].startsWith("Primary"), ref: target, list: /ToMany$/.test(f[1]), nullable: /nullable\s*:\s*true/.test(f[2]), unique: /unique\s*:\s*true/.test(f[2]) });
    }
    out.push({ name: m[1], source: "TypeORM", file, line: lineAt(src, m.index!), fields });
  }
  return out;
}

function drizzle(file: string, src: string): Entity[] {
  if (!/(pg|mysql|sqlite)Table\s*\(/.test(src)) return [];
  const out: Entity[] = [];
  const vars = new Map<string, string>();
  for (const m of src.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*(?:pg|mysql|sqlite)Table\s*\(\s*["'](\w+)["']\s*,\s*\{/g)) {
    vars.set(m[1], m[2]);
    const body = block(src, m.index! + m[0].length - 1);
    const fields: Field[] = [];
    for (const f of body.matchAll(/^\s*(\w+)\s*:\s*(\w+)\(([^\n]*)/gm)) {
      const refVar = f[3].match(/references\(\s*\(\)\s*=>\s*(\w+)\./)?.[1];
      fields.push({ name: f[1], type: f[2], pk: /primaryKey\(\)/.test(f[3]), unique: /unique\(\)/.test(f[3]), nullable: !/notNull\(\)|primaryKey\(\)/.test(f[3]), ref: refVar ? `@var:${refVar}` : undefined });
    }
    out.push({ name: m[2], source: "Drizzle", file, line: lineAt(src, m.index!), fields });
  }
  for (const e of out) for (const f of e.fields) if (f.ref?.startsWith("@var:")) f.ref = vars.get(f.ref.slice(5));
  return out;
}

const cache = new LRU<string, ReturnType<typeof finish>>(8);

function finish(entities: Entity[]) {
  // Resolve SQLAlchemy "table" references to class names.
  const byTable = new Map<string, string>();
  for (const e of entities as (Entity & { table?: string })[]) if (e.table) byTable.set(e.table, e.name);
  for (const e of entities) for (const f of e.fields) if (f.ref?.startsWith("@table:")) f.ref = byTable.get(f.ref.slice(7)) ?? f.ref.slice(7);

  const names = new Map(entities.map((e) => [e.name.toLowerCase(), e.name]));
  const relations: Relation[] = [];
  for (const e of entities) {
    for (const f of e.fields) {
      if (!f.ref) continue;
      const to = names.get(f.ref.toLowerCase());
      if (!to) { f.ref = undefined; continue; } // not a known entity (e.g. a Prisma enum or scalar)
      f.ref = to;
      // Prisma back-relation lists (Post[]) duplicate the FK side; keep them as one-to-many.
      const kind: Relation["kind"] = f.list ? (/ManyToMany|ManyToMany/.test(f.type) ? "many-to-many" : "one-to-many") : f.unique ? "one-to-one" : "many-to-one";
      relations.push({ from: e.name, to, field: f.name, kind: f.type === "ManyToMany" || (e.source === "Django" && f.list) ? "many-to-many" : kind });
    }
  }
  // Drop one-to-many entries mirrored by a many-to-one on the other side.
  const deduped = relations.filter((r) => !(r.kind === "one-to-many" && relations.some((x) => x.kind === "many-to-one" && x.from === r.to && x.to === r.from)));

  const card = { "many-to-one": "}o--||", "one-to-one": "|o--||", "many-to-many": "}o--o{", "one-to-many": "||--o{" } as const;
  const safe = (s: string) => s.replace(/[^\w-]/g, "_");
  const mermaid = ["erDiagram",
    ...entities.slice(0, 60).map((e) => `  ${safe(e.name)} {\n${e.fields.slice(0, 25).map((f) => `    ${safe(f.type || "field")} ${safe(f.name)}${f.pk ? " PK" : f.ref ? " FK" : ""}`).join("\n")}\n  }`),
    ...deduped.map((r) => `  ${safe(r.from)} ${card[r.kind]} ${safe(r.to)} : ${safe(r.field)}`),
  ].join("\n");
  return { entities, relations: deduped, mermaid, sources: [...new Set(entities.map((e) => e.source))] };
}

export async function dataModel() {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const entities: Entity[] = [];
  for (const f of repo.files) {
    if (f.size > 1_000_000 || /(^|\/)(node_modules|dist|vendor|testdata|fixtures?)\//.test(f.path)) continue;
    const p = f.path;
    const isPrisma = p.endsWith(".prisma"), isSql = /\.sql$/i.test(p), isPy = p.endsWith(".py"), isJs = /\.[cm]?[jt]sx?$/.test(p);
    if (!isPrisma && !isSql && !isPy && !isJs) continue;
    const raw = await readText(p);
    if (!raw) continue;
    if (isPrisma) entities.push(...prisma(p, raw.replace(/\/\/[^\n]*/g, "")));
    else if (isSql) entities.push(...sql(p, raw.replace(/--[^\n]*/g, "")));
    else if (isPy) { const s = stripComments(raw, "py"); entities.push(...django(p, s), ...sqlalchemy(p, s)); }
    else { const s = stripComments(raw, "js"); entities.push(...mongoose(p, s), ...typeorm(p, s), ...drizzle(p, s)); }
  }
  // SQL migrations often re-create the same table: keep the last definition.
  const seen = new Map<string, Entity>();
  for (const e of entities) seen.set(`${e.source}:${e.name.toLowerCase()}`, e);
  const result = finish([...seen.values()].sort((a, b) => a.name.localeCompare(b.name)));
  cache.set(key, result);
  return result;
}
