// Find every environment variable the code reads, and compare with .env example files.
import { getRepo, isTextCandidate, readText } from "../repo.ts";
import { languageOf } from "./languages.ts";

const PATTERNS: RegExp[] = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g,
  /process\.env\[\s*['"`]([A-Z_][A-Z0-9_]*)['"`]\s*\]/g,
  /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g,
  /Deno\.env\.get\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /Bun\.env\.([A-Z_][A-Z0-9_]*)/g,
  /os\.environ\[\s*['"]([A-Z_][A-Z0-9_]*)['"]\s*\]/g,
  /os\.environ\.get\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /os\.getenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /os\.(?:Getenv|LookupEnv)\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /env::var(?:_os)?\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /(?<![\w.:])var(?:_os)?\(\s*"([A-Z_][A-Z0-9_]*)"/g, // Rust: use std::env::var; var("X")
  /option_env!\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /rerun-if-env-changed=([A-Z_][A-Z0-9_]*)/g,
  /\benv\.(?:secret|var)\(\s*["']([A-Z_][A-Z0-9_]*)["']/g, // Cloudflare Workers (Rust and JS bindings)
  /env!\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /ENV\[\s*['"]([A-Z_][A-Z0-9_]*)['"]\s*\]/g,
  /ENV\.fetch\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /getenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /System\.getenv\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /Environment\.GetEnvironmentVariable\(\s*"([A-Z_][A-Z0-9_]*)"/g,
];

// Variables the OS, build tool or platform provides; shown, but never flagged as missing.
const PROVIDED = new Set([
  "NODE_ENV", "PATH", "HOME", "USER", "USERNAME", "PWD", "SHELL", "TMPDIR", "TEMP", "TMP", "CI", "DEBUG",
  "HOSTNAME", "LANG", "LC_ALL", "TERM", "EDITOR", "VISUAL", "DISPLAY", "OUT_DIR", "PROFILE", "TARGET", "HOST",
  "APPDATA", "LOCALAPPDATA", "USERPROFILE", "PROGRAMDATA", "PROGRAMFILES", "SYSTEMROOT", "WINDIR", "COMSPEC",
  "APPIMAGE", "APPDIR", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "DEV", "PROD", "MODE", "SSR", "BASE_URL",
  "MALLOC_ARENA_MAX", "RUST_LOG", "RUST_BACKTRACE", "GITHUB_ACTIONS", "GITHUB_TOKEN",
]);
const PROVIDED_PREFIX = /^(CARGO_|XDG_|FLATPAK_|SNAP|WAYLAND_|DBUS_|npm_|GITHUB_|RUNNER_|VITE_USER_)/;
const isProvided = (name: string) => PROVIDED.has(name) || PROVIDED_PREFIX.test(name);

// Libraries/frameworks that load a .env file, so a .env step makes sense.
const DOTENV_SIGNALS: [RegExp, RegExp][] = [
  [/(^|\/)package\.json$/, /"(dotenv|@dotenvx\/dotenvx|dotenv-flow|next|vite|nuxt|@nestjs\/config|astro)"\s*:/],
  [/(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/, /python-dotenv|pydantic-settings|django-environ/i],
  [/(^|\/)go\.mod$/, /joho\/godotenv/],
  [/(^|\/)Cargo\.toml$/, /^\s*(dotenvy|dotenv)\s*=/m],
  [/(^|\/)Gemfile$/, /dotenv/],
  [/(^|\/)composer\.json$/, /vlucas\/phpdotenv|laravel\/framework/],
];

const EXAMPLE_FILE = /(^|\/)\.env(\.[\w-]+)?\.(example|sample|template|dist|defaults)$|(^|\/)\.env\.(example|sample|template)$|(^|\/)example\.env$/;

export interface EnvUse { file: string; line: number }
export interface EnvVar { name: string; uses: EnvUse[]; documented: boolean; provided: boolean }

function parseEnvFile(text: string) {
  const keys = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) keys.set(m[1], m[2].trim());
  }
  return keys;
}

export async function envMap() {
  const repo = getRepo();
  const vars = new Map<string, EnvUse[]>();

  const sources = repo.files.filter((f) => isTextCandidate(f) && languageOf(f.path) && !/\.(md|json|ya?ml|toml)$/i.test(f.path));
  for (let i = 0; i < sources.length; i += 64) {
    await Promise.all(
      sources.slice(i, i + 64).map(async (f) => {
        const text = await readText(f.path);
        if (!text || !/env|var(?:_os)?\(/i.test(text)) return;
        const lines = text.split("\n");
        lines.forEach((ln, idx) => {
          if (!/env|var(?:_os)?\(/i.test(ln)) return;
          for (const re of PATTERNS) {
            re.lastIndex = 0;
            for (const m of ln.matchAll(re)) {
              const list = vars.get(m[1]) ?? [];
              if (list.length < 50) list.push({ file: f.path, line: idx + 1 });
              vars.set(m[1], list);
            }
          }
        });
      }),
    );
  }

  const exampleFiles = repo.files.filter((f) => EXAMPLE_FILE.test(f.path)).map((f) => f.path);
  const documented = new Set<string>();
  for (const p of exampleFiles) for (const k of parseEnvFile((await readText(p)) ?? "").keys()) documented.add(k);

  const hasDotEnv = repo.files.some((f) => /(^|\/)\.env$/.test(f.path));

  let dotenvEvidence: string | null = exampleFiles[0] ?? null;
  for (const f of repo.files) {
    if (dotenvEvidence) break;
    for (const [fileRe, contentRe] of DOTENV_SIGNALS) {
      if (fileRe.test(f.path) && contentRe.test((await readText(f.path)) ?? "")) { dotenvEvidence = f.path; break; }
    }
  }

  const list: EnvVar[] = [...vars.entries()]
    .map(([name, uses]) => ({ name, uses, documented: documented.has(name), provided: isProvided(name) }))
    .sort((a, b) => Number(a.documented || a.provided) - Number(b.documented || b.provided) || a.name.localeCompare(b.name));

  const unused = [...documented].filter((k) => !vars.has(k)).sort();
  return {
    variables: list,
    exampleFiles,
    hasDotEnv,
    usesDotenv: Boolean(dotenvEvidence),
    dotenvEvidence,
    missingFromExample: list.filter((v) => !v.documented && !v.provided).map((v) => v.name),
    documentedButUnused: unused,
  };
}
