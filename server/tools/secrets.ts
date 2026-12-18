// Secrets Scan: committed API keys, tokens and private keys. Values are never returned:
// gitleaks runs with --redact, and the built-in fallback only reports rule + location.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getRepo, isTextCandidate, readText, run, HttpError } from "../repo.ts";

export type SecretsMode = "files" | "history";
export interface SecretFinding {
  rule: string;
  description: string;
  file: string;
  line: number;
  commit: string | null;
  author: string | null;
  date: string | null;
  inCurrentFiles: boolean;
  /** "high" = a known key format (AWS, GitHub, Stripe…); "low" = a random-looking string that might be one. */
  confidence: "high" | "low";
}
export interface SecretsResult {
  mode: SecretsMode;
  engine: "gitleaks" | "builtin";
  findings: SecretFinding[];
  committedEnvFiles: string[];
  note: string | null;
}

export function findBinary(name: string): string | null {
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), path.join(os.homedir(), ".local/bin"), path.join(os.homedir(), "go/bin"), "/usr/local/bin", "/opt/homebrew/bin"];
  for (const d of dirs) {
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  return null;
}

// Fallback rules: high-confidence formats only, to keep false positives low.
export const BUILTIN_RULES: { id: string; description: string; re: RegExp }[] = [
  { id: "aws-access-key", description: "AWS access key ID", re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "github-token", description: "GitHub token", re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: "slack-token", description: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "stripe-secret-key", description: "Stripe live secret key", re: /\b(sk|rk)_live_[A-Za-z0-9]{20,}\b/ },
  { id: "google-api-key", description: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: "openai-key", description: "OpenAI API key", re: /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { id: "anthropic-key", description: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{32,}\b/ },
  { id: "private-key", description: "Private key", re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/ },
];

const confidenceOf = (rule: string): "high" | "low" => (/^generic|entropy|^(password|secret)-in/i.test(rule) ? "low" : "high");

const ENV_FILE = /(^|\/)\.env(\.[\w-]+)?$/;
const ENV_EXAMPLE = /\.(example|sample|template|dist|defaults)$/;

const cache = new Map<string, SecretsResult>();

export async function scanSecrets(mode: SecretsMode = "files", opts: { engine?: "auto" | "builtin" } = {}): Promise<SecretsResult> {
  const repo = getRepo();
  if (mode === "history" && !repo.isGit) throw new HttpError(400, "History scanning needs a git repository.");
  const key = `${repo.root}@${repo.openedAt}@${mode}@${opts.engine ?? "auto"}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const current = new Set(repo.files.map((f) => f.path));
  // .env files tracked by git are a leak even if gitleaks has no rule for their contents.
  let committedEnvFiles: string[] = [];
  if (repo.isGit) {
    const { stdout } = await run("git", ["-C", repo.root, "ls-files", "-z"], { maxBuffer: 64 * 1024 * 1024 });
    committedEnvFiles = stdout.split("\0").filter((p) => ENV_FILE.test(p) && !ENV_EXAMPLE.test(p));
  }

  const gitleaks = opts.engine === "builtin" ? null : findBinary("gitleaks");
  let findings: SecretFinding[] = [];
  let note: string | null = null;

  if (gitleaks) {
    const args = [mode === "history" ? "git" : "dir", repo.root, "--no-banner", "--redact", "--report-format", "json", "--report-path", "-", "--exit-code", "0", "--max-target-megabytes", "5"];
    const { stdout } = await run(gitleaks, args, { maxBuffer: 128 * 1024 * 1024, timeout: 300_000 });
    const raw: any[] = JSON.parse(stdout || "[]");
    const seen = new Set<string>();
    for (const f of raw) {
      const rel = path.isAbsolute(f.File) ? path.relative(repo.root, f.File) : f.File;
      const k = `${rel}:${f.StartLine}:${f.RuleID}`; // history may report the same leak in several commits
      if (seen.has(k)) continue;
      seen.add(k);
      findings.push({
        rule: f.RuleID, description: f.Description ?? f.RuleID, file: rel.split(path.sep).join("/"), line: f.StartLine,
        commit: f.Commit || null, author: f.Author || null, date: f.Date || null, inCurrentFiles: current.has(rel),
        confidence: confidenceOf(f.RuleID),
      });
    }
  } else {
    note = opts.engine === "builtin" ? null : "gitleaks isn't installed, so a smaller built-in rule set was used. Install gitleaks for 150+ rules and git history scanning.";
    if (mode === "history") throw new HttpError(400, "Scanning git history needs gitleaks. Install it: go install github.com/zricethezav/gitleaks/v8@latest");
    for (const f of repo.files) {
      if (!isTextCandidate(f)) continue;
      const text = await readText(f.path);
      if (!text) continue;
      text.split("\n").forEach((ln, i) => {
        for (const r of BUILTIN_RULES) {
          if (r.re.test(ln)) findings.push({ rule: r.id, description: r.description, file: f.path, line: i + 1, commit: null, author: null, date: null, inCurrentFiles: true, confidence: "high" });
        }
      });
    }
  }

  // In history mode, "still in your files" means the current-files scan finds the same rule in the same file.
  if (mode === "history") {
    const now = await scanSecrets("files", opts);
    const live = new Set(now.findings.map((f) => `${f.file}\0${f.rule}`));
    for (const f of findings) f.inCurrentFiles = live.has(`${f.file}\0${f.rule}`);
  }
  findings.sort((a, b) => Number(a.confidence === "low") - Number(b.confidence === "low") || Number(b.inCurrentFiles) - Number(a.inCurrentFiles) || a.file.localeCompare(b.file) || a.line - b.line);
  const result: SecretsResult = { mode, engine: gitleaks ? "gitleaks" : "builtin", findings, committedEnvFiles, note };
  if (cache.size > 8) cache.clear();
  cache.set(key, result);
  return result;
}
