// Language breakdown by file extension and line count (no external tools needed).
import { getRepo, isTextCandidate, readText, ext } from "../repo.ts";

const LANGS: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", pyi: "Python", go: "Go", rs: "Rust", java: "Java", kt: "Kotlin", kts: "Kotlin",
  swift: "Swift", c: "C", h: "C", cc: "C++", cpp: "C++", cxx: "C++", hpp: "C++", hh: "C++",
  cs: "C#", rb: "Ruby", php: "PHP", dart: "Dart", scala: "Scala", ex: "Elixir", exs: "Elixir",
  erl: "Erlang", hs: "Haskell", lua: "Lua", r: "R", jl: "Julia", zig: "Zig", nim: "Nim",
  vue: "Vue", svelte: "Svelte", astro: "Astro", html: "HTML", htm: "HTML",
  css: "CSS", scss: "SCSS", sass: "Sass", less: "Less",
  sh: "Shell", bash: "Shell", zsh: "Shell", fish: "Shell", ps1: "PowerShell",
  sql: "SQL", prisma: "Prisma", graphql: "GraphQL", gql: "GraphQL", proto: "Protobuf",
  md: "Markdown", mdx: "Markdown", rst: "reStructuredText", tex: "TeX",
  json: "JSON", jsonc: "JSON", yaml: "YAML", yml: "YAML", toml: "TOML", xml: "XML", ini: "INI",
  tf: "Terraform", hcl: "HCL", nix: "Nix", gradle: "Gradle", cmake: "CMake",
};

const SPECIAL: Record<string, string> = {
  Dockerfile: "Dockerfile", Makefile: "Makefile", Justfile: "Just", Rakefile: "Ruby", Gemfile: "Ruby",
};

const PROSE_OR_DATA = new Set(["Markdown", "reStructuredText", "TeX", "JSON", "YAML", "TOML", "XML", "INI"]);

export function languageOf(p: string): string | null {
  const base = p.split("/").pop() ?? p;
  return SPECIAL[base] ?? LANGS[ext(p)] ?? null;
}

export interface LangStat { language: string; files: number; lines: number; bytes: number; kind: "code" | "data" }

export async function languages() {
  const repo = getRepo();
  const stats = new Map<string, LangStat>();
  let totalLines = 0;
  const largest: { path: string; lines: number }[] = [];

  const candidates = repo.files.filter(isTextCandidate);
  // Read in small batches to keep memory and file handles bounded.
  for (let i = 0; i < candidates.length; i += 64) {
    await Promise.all(
      candidates.slice(i, i + 64).map(async (f) => {
        const lang = languageOf(f.path);
        if (!lang) return;
        const text = await readText(f.path);
        if (text == null) return;
        const lines = text ? text.split("\n").length : 0;
        const s = stats.get(lang) ?? { language: lang, files: 0, lines: 0, bytes: 0, kind: PROSE_OR_DATA.has(lang) ? "data" : "code" };
        s.files++; s.lines += lines; s.bytes += f.size;
        stats.set(lang, s);
        totalLines += lines;
        if (!PROSE_OR_DATA.has(lang)) largest.push({ path: f.path, lines });
      }),
    );
  }

  largest.sort((a, b) => b.lines - a.lines);
  return {
    languages: [...stats.values()].sort((a, b) => b.lines - a.lines),
    totalLines,
    largestFiles: largest.slice(0, 10),
  };
}
