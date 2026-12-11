// Code search powered by ripgrep (falls back to a slow JS scan if rg is missing).
import { getRepo, isTextCandidate, readText, run, IGNORED_DIRS, HttpError } from "../repo.ts";

export interface Hit { file: string; line: number; text: string }

const MAX_HITS = 500;

export async function search(query: string, opts: { regex?: boolean; caseSensitive?: boolean }) {
  const repo = getRepo();
  if (!query.trim()) return { hits: [], engine: "none", truncated: false };
  if (query.length > 500) throw new HttpError(400, "Search query is too long.");
  if (opts.regex) {
    try { new RegExp(query); } catch { throw new HttpError(400, "That is not a valid regular expression."); }
  }

  try {
    const args = ["--json", "--max-columns", "300", "--max-count", "50"];
    if (!opts.regex) args.push("--fixed-strings");
    args.push(opts.caseSensitive ? "--case-sensitive" : "--smart-case");
    for (const d of IGNORED_DIRS) args.push("-g", `!${d}/`); // match the file list used by every other tool
    args.push("-e", query, "--", ".");
    const { stdout } = await run("rg", args, { cwd: repo.root, maxBuffer: 64 * 1024 * 1024, timeout: 20_000 }).catch((e) => {
      if (e.code === 1) return { stdout: "" }; // rg exit 1 = no matches
      if (e.code === 2 && /regex/i.test(e.stderr ?? "")) throw new HttpError(400, "That regular expression is not supported.");
      throw e;
    });
    const hits: Hit[] = [];
    for (const line of stdout.split("\n")) {
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.type !== "match") continue;
      hits.push({
        file: msg.data.path.text.replace(/^\.\//, ""),
        line: msg.data.line_number,
        text: (msg.data.lines.text ?? "").replace(/\n$/, ""),
      });
      if (hits.length >= MAX_HITS) break;
    }
    return { hits, engine: "ripgrep", truncated: hits.length >= MAX_HITS };
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }

  // Fallback when ripgrep is not installed.
  const re = opts.regex
    ? new RegExp(query, opts.caseSensitive ? "" : "i")
    : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), opts.caseSensitive ? "" : "i");
  const hits: Hit[] = [];
  for (const f of repo.files) {
    if (!isTextCandidate(f)) continue; // repo.files already excludes IGNORED_DIRS
    const text = await readText(f.path);
    if (!text) continue;
    text.split("\n").forEach((ln, i) => {
      if (hits.length < MAX_HITS && re.test(ln)) hits.push({ file: f.path, line: i + 1, text: ln.slice(0, 300) });
    });
    if (hits.length >= MAX_HITS) break;
  }
  return { hits, engine: "builtin", truncated: hits.length >= MAX_HITS };
}
