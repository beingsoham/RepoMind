// Symbol Explorer: functions, classes, types and more across JS/TS, Python, Go, Rust and Java/Kotlin.
// Regex-based (comments stripped first), so it's fast and needs no native parsers.
import { LRU } from "../lru.ts";
import { getRepo, readText } from "../repo.ts";
import { stripComments, langOf } from "./graph.ts";

export type SymbolKind = "function" | "method" | "class" | "component" | "interface" | "type" | "enum" | "struct" | "trait" | "constant";
export interface Sym { name: string; kind: SymbolKind; file: string; line: number; exported: boolean; signature: string }

type Rule = [RegExp, (m: RegExpMatchArray, file: string) => Omit<Sym, "file" | "line" | "signature"> | null];
const up = (s: string) => /^[A-Z]/.test(s);

const RULES: Record<string, Rule[]> = {
  js: [
    [/^\s*(export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, (m, f) => ({ name: m[2], kind: up(m[2]) && /\.[jt]sx$/.test(f) ? "component" : "function", exported: Boolean(m[1]) })],
    [/^\s*(export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, (m) => ({ name: m[2], kind: "class", exported: Boolean(m[1]) })],
    [/^\s*(export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, (m) => ({ name: m[2], kind: "interface", exported: Boolean(m[1]) })],
    [/^\s*(export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, (m) => ({ name: m[2], kind: "type", exported: Boolean(m[1]) })],
    [/^\s*(export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, (m) => ({ name: m[2], kind: "enum", exported: Boolean(m[1]) })],
    [/^\s*(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=>/, (m, f) => ({ name: m[2], kind: up(m[2]) && /\.[jt]sx$/.test(f) ? "component" : "function", exported: Boolean(m[1]) })],
    [/^\s*export\s+const\s+([A-Z][A-Z0-9_]+)\s*=/, (m) => ({ name: m[1], kind: "constant", exported: true })],
    // CommonJS: exports.total = (xs) => …  /  module.exports.load = async function () {}
    [/^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/, (m) => ({ name: m[1], kind: "function", exported: true })],
  ],
  py: [
    [/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: m[1].length ? "method" : "function", exported: !m[2].startsWith("_") })],
    [/^(\s*)class\s+([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: "class", exported: !m[2].startsWith("_") })],
    [/^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/, (m) => ({ name: m[1], kind: "constant", exported: true })],
  ],
  go: [
    [/^func\s+(\([^)]*\)\s*)?([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: m[1] ? "method" : "function", exported: up(m[2]) })],
    [/^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/, (m) => ({ name: m[1], kind: m[2] === "struct" ? "struct" : "interface", exported: up(m[1]) })],
    [/^type\s+([A-Za-z_]\w*)\s+(?!struct|interface)\S/, (m) => ({ name: m[1], kind: "type", exported: up(m[1]) })],
  ],
  rs: [
    [/^(\s*)(pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)/, (m) => ({ name: m[3], kind: m[1].length ? "method" : "function", exported: Boolean(m[2]) })],
    [/^\s*(pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: "struct", exported: Boolean(m[1]) })],
    [/^\s*(pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: "enum", exported: Boolean(m[1]) })],
    [/^\s*(pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)/, (m) => ({ name: m[2], kind: "trait", exported: Boolean(m[1]) })],
    [/^\s*(pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)\s*(?:<[^=]*>)?\s*=/, (m) => ({ name: m[2], kind: "type", exported: Boolean(m[1]) })],
    [/^\s*(pub(?:\([^)]*\))?\s+)?(?:const|static)\s+([A-Z][A-Z0-9_]+)\s*:/, (m) => ({ name: m[2], kind: "constant", exported: Boolean(m[1]) })],
  ],
  jvm: [
    [/^\s*((?:public|protected|private|internal|abstract|final|sealed|open|data|static)\s+)*(class|interface|enum|record|object)\s+([A-Za-z_]\w*)/, (m) => ({ name: m[3], kind: m[2] === "interface" ? "interface" : m[2] === "enum" ? "enum" : "class", exported: !/private/.test(m[0]) })],
    [/^\s*(?:(?:public|private|protected|internal|override|suspend|inline)\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(/, (m) => ({ name: m[1], kind: "function", exported: !/private/.test(m[0]) })],
  ],
};

const familyOf = (p: string) => {
  const l = langOf(p);
  if (l) return l;
  return /\.(java|kt|kts|scala)$/.test(p) ? "jvm" : null;
};

const cache = new LRU<string, Sym[]>(8);

export async function allSymbols(): Promise<Sym[]> {
  const repo = getRepo();
  const key = `${repo.root}@${repo.openedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const out: Sym[] = [];
  for (const f of repo.files) {
    const fam = familyOf(f.path);
    if (!fam || f.size > 512_000 || /\.min\.js$|\.d\.ts$/.test(f.path)) continue;
    const raw = await readText(f.path);
    if (!raw) continue;
    const src = stripComments(raw, fam === "jvm" ? "js" : (fam as "js"));
    const rawLines = raw.split("\n");
    src.split("\n").forEach((line, i) => {
      for (const [re, make] of RULES[fam]) {
        const m = line.match(re);
        if (!m) continue;
        const s = make(m, f.path);
        if (s) out.push({ ...s, file: f.path, line: i + 1, signature: (rawLines[i] ?? line).trim().slice(0, 160) });
        break;
      }
    });
  }
  cache.set(key, out);
  return out;
}

export async function searchSymbols(q: string, opts: { kind?: string; exportedOnly?: boolean; limit?: number } = {}) {
  const all = await allSymbols();
  const needle = q.trim().toLowerCase();
  const counts: Record<string, number> = {};
  for (const s of all) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  let list = all.filter((s) => (!opts.kind || s.kind === opts.kind) && (!opts.exportedOnly || s.exported));
  if (needle) {
    // Exact name first, then prefix, then substring.
    const rank = (s: Sym) => { const n = s.name.toLowerCase(); return n === needle ? 0 : n.startsWith(needle) ? 1 : n.includes(needle) ? 2 : 3; };
    list = list.filter((s) => rank(s) < 3).sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.file.localeCompare(b.file));
  }
  const limit = Math.min(opts.limit ?? 300, 1000);
  return { total: all.length, matched: list.length, counts, symbols: list.slice(0, limit) };
}
