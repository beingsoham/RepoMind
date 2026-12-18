#!/usr/bin/env node
// PR review pack from the command line or CI. Reads git and files only; the change is never executed.
// Usage: repomind-review [--repo <path>] [--base <ref>] [--out <file>] [--json] [--fail-on high|medium|never] [--github]
import fs from "node:fs";
import { register } from "tsx/esm/api";
register();

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback; };
const flag = (name) => argv.includes(name);
if (flag("--help") || flag("-h")) {
  console.log("Usage: repomind-review [--repo <path>] [--base <ref>] [--out <file>] [--json] [--fail-on high|medium|never] [--github]");
  process.exit(0);
}
const failOn = opt("--fail-on", "never");
if (!["high", "medium", "never"].includes(failOn)) { console.error("--fail-on must be high, medium or never."); process.exit(2); }

try {
  const { openRepo } = await import("../server/repo.ts");
  const { reviewPack } = await import("../server/tools/prreview.ts");
  await openRepo(opt("--repo", process.cwd()), { remember: false });
  const r = await reviewPack(opt("--base", undefined));
  const out = flag("--json") ? JSON.stringify({ ...r, markdown: undefined }, null, 2) : r.markdown;
  if (opt("--out", null)) fs.writeFileSync(opt("--out"), out);
  else process.stdout.write(out);
  if (flag("--github")) {
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `level=${r.level}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.markdown);
  }
  console.error(`RepoMind review: ${r.level} · ${r.headline}`);
  process.exit(failOn === "high" && r.level === "high" ? 1 : failOn === "medium" && r.level !== "low" ? 1 : 0);
} catch (e) {
  let msg = e?.message ?? String(e);
  if (/Unknown commit or branch/.test(msg)) msg += "\nThe base branch isn't available. In GitHub Actions, check out with `fetch-depth: 0`.";
  console.error(`RepoMind review failed: ${msg}`);
  process.exit(2);
}
