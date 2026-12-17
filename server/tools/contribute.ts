// Contributor Hub: what a newcomer can work on, how to get set up, and a CONTRIBUTING.md built from facts.
// Everything is read from the repository itself. Time estimates are rough, and say so.
import { getRepo, readText, run, hasFile } from "../repo.ts";
import { languageOf } from "./languages.ts";
import { isTestFile } from "./blast.ts";
import { allSymbols } from "./symbols.ts";
import { testGaps } from "./testgaps.ts";
import { docsDrift } from "./docsdrift.ts";
import { goodFirstFiles } from "./firstfiles.ts";
import { setupDoctor, type Step, type Check } from "./setup.ts";
import { dependencyGraph } from "./graph.ts";
import { architecture, type GeneratedDoc } from "./docsgen.ts";
import { ownership } from "./ownership.ts";
import { loadCodeowners } from "./whoask.ts";

// ---------- tasks ----------
export type TaskKind = "starter" | "docs-fix" | "document" | "todo" | "tests";
export type Difficulty = "easy" | "medium" | "hard";
export interface Task {
  id: string;
  kind: TaskKind;
  title: string;
  file: string;
  line?: number;
  detail: string;
  language: string | null;
  /** Rough time for someone new to the code. */
  minutes: 15 | 30 | 60 | 120 | 240;
  difficulty: Difficulty;
  steps: string[];
}
export interface TasksResult {
  tasks: Task[];
  counts: Record<TaskKind, number>;
  languages: { name: string; tasks: number }[];
  testCommand: string | null;
}

const DATA_LANGS = new Set(["Markdown", "reStructuredText", "TeX", "JSON", "YAML", "TOML", "XML", "INI", "HTML", "CSS", "SCSS", "Sass", "Less"]);
const TODO = /\b(TODO|FIXME|HACK|XXX)(?:\([^)]*\))?:\s*([^\n]{0,140})/;
const CAPS: Record<TaskKind, number> = { starter: 6, "docs-fix": 40, document: 40, todo: 100, tests: 25 };
const SKIP_PATH = /(^|\/)(vendor|third_party|testdata|fixtures?|migrations|generated|__snapshots__)\/|\.min\.[cm]?js$|\.d\.ts$/;

const noteMinutes = (t: string): Task["minutes"] => (t === "HACK" ? 120 : 60);

/** Is the line above (or, in Python, below) a declaration a comment or docstring? */
function documented(lines: string[], at: number, py: boolean): boolean {
  if (py) {
    for (let i = at + 1; i < Math.min(lines.length, at + 6); i++) {
      const t = lines[i].trim();
      if (/^[rRuUbB]?("""|''')/.test(t) || /^[rRuUbB]?("|')/.test(t)) return true;
      if (t.endsWith(":")) { const nx = (lines[i + 1] ?? "").trim(); return /^[rRuUbB]?("""|'''|"|')/.test(nx); }
    }
    return false;
  }
  for (let i = at - 1; i >= Math.max(0, at - 4); i--) {
    const t = lines[i].trim();
    if (!t) return false;
    if (/^(@|#\[|#!\[)/.test(t)) continue; // decorators and attributes sit between the comment and the code
    return /(\*\/|^\/\/|^\*|^\/\*\*|^\/\/\/|^#)/.test(t);
  }
  return false;
}

export async function contributionFinder(): Promise<TasksResult> {
  const repo = getRepo();
  const tasks: Task[] = [];
  const cmds = await detectCommands();
  const test = cmds.test;
  const add = (t: Omit<Task, "id" | "language">) => tasks.push({ ...t, id: `${t.kind}:${t.file}:${t.line ?? ""}`, language: languageOf(t.file) });

  // Good first files
  try {
    for (const f of (await goodFirstFiles()).files.slice(0, CAPS.starter)) {
      add({ kind: "starter", title: `Make a first change in ${f.path.split("/").pop()}`, file: f.path, difficulty: "easy", minutes: 60,
        detail: f.reasons.join("; ") + (f.cautions.length ? `. Watch out: ${f.cautions.join("; ")}` : ""),
        steps: ["Read the file once, top to bottom", "Pick something small: a clearer name, a missing check, a comment that is wrong", f.tests.length ? `Run the tests that cover it: ${f.tests[0]}` : "Add a small test for what you change", "Open a pull request with one focused change"] });
    }
  } catch { /* optional */ }

  // Docs that mention things that no longer exist
  try {
    for (const d of (await docsDrift()).drift.slice(0, CAPS["docs-fix"])) {
      add({ kind: "docs-fix", title: `Fix ${d.doc}: ${d.mention}`, file: d.doc, line: d.line, difficulty: "easy", minutes: 15, detail: d.detail,
        steps: [`Open ${d.doc} at line ${d.line}`, "Check what the code does now, then update the doc to match", "Open a pull request. Docs fixes are always welcome"] });
    }
  } catch { /* optional */ }

  // Exported functions and classes with no comment
  try {
    const syms = (await allSymbols()).filter((s) => s.exported && (s.kind === "function" || s.kind === "class") && !isTestFile(s.file) && !SKIP_PATH.test(s.file) && !DATA_LANGS.has(languageOf(s.file) ?? ""));
    const perFile = new Map<string, number>();
    const cache = new Map<string, string[]>();
    for (const s of syms) {
      if (tasks.filter((t) => t.kind === "document").length >= CAPS.document) break;
      if ((perFile.get(s.file) ?? 0) >= 2 || s.name.length < 4 || /^(get|set|is|to)[A-Z_]/.test(s.name) && s.signature.length < 40) continue;
      let lines = cache.get(s.file);
      if (!lines) { lines = ((await readText(s.file)) ?? "").split("\n"); cache.set(s.file, lines); }
      if (lines.length > 4000 || documented(lines, s.line - 1, s.file.endsWith(".py"))) continue;
      perFile.set(s.file, (perFile.get(s.file) ?? 0) + 1);
      add({ kind: "document", title: `Document \`${s.name}\``, file: s.file, line: s.line, difficulty: "easy", minutes: 15,
        detail: `${s.kind === "class" ? "Class" : "Function"} exported without a comment: ${s.signature}`,
        steps: [`Read \`${s.name}\` at ${s.file}:${s.line} and see where it is used (Code search)`, "Write a short comment: what it does, what it takes, what it returns, what can go wrong", "Open a pull request"] });
    }
  } catch { /* optional */ }

  // TODO and FIXME notes in code
  try {
    let n = 0;
    outer: for (const f of repo.files) {
      const lang = languageOf(f.path);
      if (!lang || DATA_LANGS.has(lang) || SKIP_PATH.test(f.path) || f.size > 300_000) continue;
      const src = await readText(f.path);
      if (!src || !/TODO|FIXME|HACK|XXX/.test(src)) continue;
      const lines = src.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.length > 500) continue;
        const m = l.match(TODO);
        if (!m || !/(\/\/|#|\/\*|^\s*\*|--)[^"'`]*\b(TODO|FIXME|HACK|XXX)\b/.test(l)) continue;
        const text = m[2].trim().replace(/\*\/\s*$/, "").trim();
        if (text.length < 8) continue; // "TODO:" alone isn't a task
        add({ kind: "todo", title: `${m[1]}: ${text}`, file: f.path, line: i + 1, difficulty: m[1] === "TODO" ? "easy" : "medium", minutes: noteMinutes(m[1]),
          detail: `${isTestFile(f.path) ? "In a test file. " : ""}Left by a previous author at ${f.path}:${i + 1}.`,
          steps: ["Read the code around the note to see what it is waiting for", "Check the git history for that line (File explorer → blame) to see why it was left", "Ask in an issue before starting if it looks bigger than it reads", "Remove the note in the same pull request that fixes it"] });
        if (++n >= CAPS.todo) break outer;
      }
    }
  } catch { /* optional */ }

  // Source files no test reaches
  try {
    const gaps = (await testGaps("1y")).gaps.filter((g) => g.coverage === "none" && g.kind === "code").slice(0, CAPS.tests);
    for (const g of gaps) {
      add({ kind: "tests", title: `Add tests for ${g.path.split("/").pop()}`, file: g.path, difficulty: g.dependents <= 2 ? "easy" : g.dependents <= 8 ? "medium" : "hard",
        minutes: g.lines <= 60 ? 30 : g.lines <= 200 ? 60 : 120,
        detail: `${g.lines} lines, ${g.dependents} file${g.dependents === 1 ? "" : "s"} depend on it${g.exports.length ? `, exports ${g.exports.slice(0, 4).join(", ")}` : ""}. No test reaches it.`,
        steps: [`Create ${g.suggestedTest}`, "Open Test Gap Finder for this file and copy the generated starting point", "Replace each TODO with a real check of what the function should return", test ? `Run \`${test}\` until it passes` : "Run the project's tests until they pass"] });
    }
  } catch { /* optional */ }

  const counts: Record<TaskKind, number> = { starter: 0, "docs-fix": 0, document: 0, todo: 0, tests: 0 };
  const langs = new Map<string, number>();
  for (const t of tasks) { counts[t.kind]++; if (t.language) langs.set(t.language, (langs.get(t.language) ?? 0) + 1); }
  return { tasks, counts, languages: [...langs.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, tasks: n })), testCommand: test };
}

// ---------- commands and setup ----------
export interface Commands { install: string | null; test: string | null; lint: string | null; typecheck: string | null; format: string | null; build: string | null; dev: string | null }

export async function detectCommands(): Promise<Commands> {
  const c: Commands = { install: null, test: null, lint: null, typecheck: null, format: null, build: null, dev: null };
  if (hasFile("package.json")) {
    let pkg: any = {};
    try { pkg = JSON.parse((await readText("package.json")) ?? "{}"); } catch { /* not JSON */ }
    const s: Record<string, string> = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
    const pm = hasFile("pnpm-lock.yaml") ? "pnpm" : hasFile("yarn.lock") ? "yarn" : hasFile("bun.lockb") || hasFile("bun.lock") ? "bun" : "npm";
    const runner = (name: string) => (pm === "npm" ? (name === "test" ? "npm test" : `npm run ${name}`) : pm === "bun" ? `bun run ${name}` : `${pm} ${name}`);
    const pick = (...names: string[]) => { const n = names.find((x) => typeof s[x] === "string"); return n ? runner(n) : null; };
    c.install = pm === "npm" ? (hasFile("package-lock.json") ? "npm ci" : "npm install") : `${pm} install`;
    c.test = pick("test"); c.lint = pick("lint"); c.typecheck = pick("typecheck", "type-check", "check-types", "tsc"); c.format = pick("format", "fmt"); c.build = pick("build"); c.dev = pick("dev", "start");
  }
  const py = hasFile("pyproject.toml") || hasFile("requirements.txt") || hasFile("setup.py");
  if (py && !c.test) {
    const blob = (await readText("pyproject.toml")) ?? (await readText("requirements.txt")) ?? "";
    if (/pytest/i.test(blob) || hasFile("conftest.py") || getRepo().files.some((f) => /(^|\/)test_[^/]+\.py$/.test(f.path))) c.test = "pytest";
    if (/\bruff\b/.test(blob) || hasFile("ruff.toml") || hasFile(".ruff.toml")) c.lint ??= "ruff check .";
    c.install ??= hasFile("pyproject.toml") ? "pip install -e ." : hasFile("requirements.txt") ? "pip install -r requirements.txt" : null;
  }
  if (hasFile("go.mod")) { c.test ??= "go test ./..."; c.lint ??= "go vet ./..."; c.build ??= "go build ./..."; }
  if (hasFile("Cargo.toml")) { c.test ??= "cargo test"; c.lint ??= "cargo clippy"; c.format ??= "cargo fmt"; c.build ??= "cargo build"; }
  const mk = getRepo().files.find((f) => /^(GNU)?[Mm]akefile$/.test(f.path));
  if (mk) {
    const targets = new Set([...(((await readText(mk.path)) ?? "").matchAll(/^([A-Za-z0-9_.-]+)\s*:(?!=)/gm))].map((m) => m[1]));
    if (targets.has("test")) c.test ??= "make test";
    if (targets.has("lint")) c.lint ??= "make lint";
    if (targets.has("build")) c.build ??= "make build";
  }
  return c;
}

/** Remove any password or token from a git remote before showing it. */
export function cleanRemote(url: string): string {
  return url.trim().replace(/^(https?:\/\/)[^/@\s]+@/i, "$1").replace(/^(ssh:\/\/)[^/@\s]+:[^/@\s]*@/i, "$1");
}
export function parseRemote(url: string): { host: "github" | "gitlab" | "other"; owner: string | null; name: string | null } {
  const m = url.match(/^(?:https?:\/\/|ssh:\/\/(?:git@)?|git@)([^/:]+)[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (!m) return { host: "other", owner: null, name: null };
  const host = /(^|\.)github\.com$/i.test(m[1]) ? "github" : /(^|\.)gitlab\.com$/i.test(m[1]) ? "gitlab" : "other";
  return { host, owner: m[2], name: m[3] };
}

async function git(args: string[]) {
  const repo = getRepo();
  if (!repo.isGit) return null;
  try { return (await run("git", ["-C", repo.root, ...args], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim(); } catch { return null; }
}

/** "conventional" when most recent commit subjects look like `feat(scope): …`. */
export async function commitStyle(): Promise<"conventional" | "plain" | null> {
  const out = await git(["log", "-n", "100", "--no-merges", "--format=%s"]);
  if (!out) return null;
  const subjects = out.split("\n").filter(Boolean);
  if (subjects.length < 5) return null;
  const n = subjects.filter((s) => /^(feat|fix|docs|chore|refactor|test|tests|perf|build|ci|style|revert)(\([^)]*\))?!?:\s/i.test(s)).length;
  return n / subjects.length >= 0.6 ? "conventional" : "plain";
}

export interface ContributorSetup {
  name: string;
  remote: string | null;
  host: "github" | "gitlab" | "other" | null;
  defaultBranch: string | null;
  commitStyle: "conventional" | "plain" | null;
  commands: Commands;
  steps: Step[];
  checks: Check[];
  checklist: { text: string; command?: string }[];
  templates: { pullRequest: string | null; issues: string[]; conduct: string | null; security: string | null; license: string | null };
}

const fileMatch = (re: RegExp) => getRepo().files.map((f) => f.path).find((p) => re.test(p)) ?? null;

export async function contributorSetup(): Promise<ContributorSetup> {
  const repo = getRepo();
  const [commands, style, doctor] = [await detectCommands(), await commitStyle(), await setupDoctor()];
  const remoteRaw = await git(["remote", "get-url", "origin"]);
  const remote = remoteRaw ? cleanRemote(remoteRaw) : null;
  const parsed = remote ? parseRemote(remote) : null;
  const head = await git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const defaultBranch = head ? head.replace(/^origin\//, "") : await git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const dir = (parsed?.name ?? repo.name).replace(/[^\w.-]/g, "");

  const steps: Step[] = [];
  if (parsed?.host === "github" && parsed.owner && parsed.name) {
    steps.push({ title: "Fork the repository and clone your copy", commands: [`gh repo fork ${parsed.owner}/${parsed.name} --clone`],
      note: `No GitHub CLI? Click Fork on the repository page, then run: git clone https://github.com/YOUR-USERNAME/${parsed.name}.git` });
  } else if (remote) {
    steps.push({ title: "Clone the repository", commands: [`git clone ${remote}`], note: "If you don't have write access, fork it first and clone your fork." });
  } else {
    steps.push({ title: "Get the code", commands: [], note: "This folder has no git remote. Clone the project from where it is hosted." });
  }
  steps.push({ title: "Go into the folder", commands: [`cd ${dir}`] });
  for (const s of doctor.steps) {
    if (/^Run the tests/i.test(s.title)) continue; // shown once, below, with the "before you change anything" note
    if (/^Start the app/i.test(s.title)) { steps.push({ ...s, note: undefined }); continue; } // its note just repeats the script body
    steps.push({ ...s, note: s.note?.replace(/\s*Also add:.*$/s, "") }); // that list can include variables only tests use
  }
  if (commands.test) steps.push({ title: "Check the tests pass before you change anything", commands: [commands.test], note: "If something fails now, it is not your change. Mention it in your pull request." });
  const prefix = style === "conventional" ? "feat/" : "";
  steps.push({ title: "Start a branch for your change", commands: [`git switch -c ${prefix}short-description`], note: "One branch per change keeps pull requests small and easy to review." });
  const check = [commands.lint, commands.typecheck, commands.test].filter(Boolean) as string[];
  if (check.length) steps.push({ title: "Before you push, run the project's checks", commands: check });
  const msg = style === "conventional" ? 'git commit -m "fix(scope): what you changed"' : 'git commit -m "Short description of what you changed"';
  steps.push({ title: "Commit and push", commands: ["git add -A", msg, "git push -u origin HEAD"], note: style === "conventional" ? "This project writes commit messages like `fix(scope): summary`." : undefined });
  if (parsed?.host === "github") steps.push({ title: "Open the pull request", commands: ["gh pr create --fill"], note: "Or use the link git prints after pushing." });

  const prTemplate = fileMatch(/^(\.github\/|docs\/)?pull_request_template\.md$/i);
  const issueTemplates = repo.files.map((f) => f.path).filter((p) => /^\.github\/ISSUE_TEMPLATE\/[^/]+\.(md|ya?ml)$/i.test(p));
  const checklist: ContributorSetup["checklist"] = [];
  if (commands.test) checklist.push({ text: "Tests pass", command: commands.test });
  if (commands.lint) checklist.push({ text: "Lint is clean", command: commands.lint });
  if (commands.typecheck) checklist.push({ text: "Types check", command: commands.typecheck });
  checklist.push({ text: commands.test ? "New behaviour has a test" : "You tried the change by hand and it works" });
  checklist.push({ text: "Docs updated if you changed something people use" });
  checklist.push({ text: "The pull request does one thing and its description says why" });
  if (style === "conventional") checklist.push({ text: "Commit message follows `type(scope): summary`" });
  if (prTemplate) checklist.push({ text: `Pull request template filled in (${prTemplate})` });

  return {
    name: repo.name, remote, host: parsed?.host ?? null, defaultBranch: defaultBranch || null, commitStyle: style, commands, steps, checks: doctor.checks, checklist,
    templates: { pullRequest: prTemplate, issues: issueTemplates, conduct: fileMatch(/^(\.github\/)?code_of_conduct\.md$/i), security: fileMatch(/^(\.github\/)?security\.md$/i), license: fileMatch(/^(license|licence|copying)(\.\w+)?$/i) },
  };
}

// ---------- CONTRIBUTING.md ----------
const today = () => new Date().toISOString().slice(0, 10);

export async function contributingDoc(): Promise<GeneratedDoc> {
  const repo = getRepo();
  const [setup, tasks, graph] = [await contributorSetup(), await contributionFinder().catch(() => null), await dependencyGraph().catch(() => null)];
  let pkgName: string | null = null;
  try { pkgName = JSON.parse((await readText("package.json")) ?? "{}").name ?? null; } catch { /* not JSON */ }
  const name = pkgName ?? repo.name;
  const L: string[] = [];
  L.push(`<!-- Generated by RepoMind on ${today()} from the repository's own files and git history. Review it before committing. -->`);
  L.push(`# Contributing to ${name}`);
  L.push(`Thanks for helping. This guide is short on purpose: how to run the project, how to make a change, and where to start.`);

  const ways: string[] = [];
  if (tasks) {
    if (tasks.counts["docs-fix"]) ways.push(`**Fix the docs.** ${tasks.counts["docs-fix"]} place${tasks.counts["docs-fix"] > 1 ? "s" : ""} in the docs mention something the code no longer has.`);
    if (tasks.counts.tests) ways.push(`**Add tests.** ${tasks.counts.tests} source file${tasks.counts.tests > 1 ? "s have" : " has"} no test that reaches ${tasks.counts.tests > 1 ? "them" : "it"}.`);
    if (tasks.counts.todo) ways.push(`**Pick up a note.** The code has ${tasks.counts.todo} TODO/FIXME note${tasks.counts.todo > 1 ? "s" : ""}. Search for \`TODO\` or \`FIXME\`.`);
    if (tasks.counts.document) ways.push(`**Explain the code.** Some exported functions and classes have no comment.`);
  }
  ways.push("**Report a bug or suggest an idea** by opening an issue. Say what you did, what you expected and what happened.");
  L.push("## Ways to help", ways.map((w) => `- ${w}`).join("\n"));

  const stepMd = setup.steps.map((s, i) => `${i + 1}. **${s.title}**${s.commands.length ? `\n\n    \`\`\`bash\n${s.commands.map((c) => `    ${c}`).join("\n")}\n    \`\`\`` : ""}${s.note ? `\n\n    ${s.note}` : ""}`).join("\n\n");
  L.push("## Getting set up", stepMd);

  const cmdRows = ([["Run it", setup.commands.dev], ["Test", setup.commands.test], ["Lint", setup.commands.lint], ["Check types", setup.commands.typecheck], ["Format", setup.commands.format], ["Build", setup.commands.build]] as const).filter(([, c]) => c);
  if (cmdRows.length) L.push("## Everyday commands", "| Task | Command |\n|---|---|\n" + cmdRows.map(([t, c]) => `| ${t} | \`${c}\` |`).join("\n"));

  if (graph) {
    const arch = architecture(graph);
    const rows = arch.areas.slice(0, 10);
    if (rows.length) L.push("## Where things live", "```\n" + rows.map((a) => `${a.name.padEnd(26)} ${String(a.files).padStart(4)} ${a.files === 1 ? "file " : "files"}${a.convention ? `  ${a.convention}` : ""}`).join("\n") + "\n```");
  }

  L.push("## Making a change",
    [
      "- Keep each pull request to one change.",
      setup.commitStyle === "conventional" ? "- Write commit messages like `feat(scope): summary` or `fix(scope): summary`. That is how this project's history reads." : "- Write a short, clear commit message that says what changed.",
      setup.commands.test ? "- Add or update a test for any behaviour you change." : "- Describe in the pull request how you checked your change.",
      "- Update the docs if you change something people use.",
      setup.templates.pullRequest ? `- Fill in the pull request template (\`${setup.templates.pullRequest}\`).` : "",
    ].filter(Boolean).join("\n"),
    "### Before you open the pull request\n\n" + setup.checklist.map((c) => `- [ ] ${c.text}${c.command ? `: \`${c.command}\`` : ""}`).join("\n"));

  // Who to ask: CODEOWNERS when there is one, otherwise whoever knows the area best and is still active.
  const co = await loadCodeowners();
  if (co) {
    L.push("## Who reviews what", `Reviewers are set in \`${co.source}\`. They are asked for review automatically when you open a pull request.`);
  } else if (repo.isGit) {
    try {
      const o = await ownership();
      const inactive = new Set(o.authors.filter((a) => a.inactive).map((a) => a.name));
      const rows = o.areas.filter((a) => !a.dir.includes("/") && a.files >= 3).slice(0, 6)
        .map((a) => ({ dir: a.dir, who: a.owners.find((x) => !inactive.has(x.author))?.author })).filter((r) => r.who);
      if (rows.length) L.push("## Who knows what", "From the git history, the people who changed each area most recently:", "| Area | Ask |\n|---|---|\n" + rows.map((r) => `| \`${r.dir}\` | ${r.who!.replace(/\|/g, "\\|")} |`).join("\n"));
    } catch { /* optional */ }
  }

  const more: string[] = [];
  if (setup.templates.security) more.push(`- Found a security problem? Don't open a public issue. Follow [${setup.templates.security}](${setup.templates.security}).`);
  if (setup.templates.conduct) more.push(`- Please follow the [Code of Conduct](${setup.templates.conduct}).`);
  if (setup.templates.license) more.push(`- By contributing you agree your work is released under the project's license (see [${setup.templates.license}](${setup.templates.license})).`);
  if (more.length) L.push("## Good to know", more.join("\n"));

  const existing = repo.files.find((f) => /^(\.github\/|docs\/)?contributing(\.\w+)?$/i.test(f.path));
  return { id: "contributing", filename: "CONTRIBUTING.md", title: "CONTRIBUTING", content: L.join("\n\n") + "\n", exists: Boolean(existing) };
}
