<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/repomind-wordmark-dark.svg">
    <img src="assets/repomind-wordmark-light.svg" alt="RepoMind" width="300">
  </picture>
</p>

<p align="center"><b>Every repo tool. One place.</b></p>

<p align="center">
  <a href="https://github.com/beingsoham/RepoMind/actions/workflows/ci.yml"><img src="https://github.com/beingsoham/RepoMind/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-34D058" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runs-100%25%20local-67e8b0" alt="Runs 100% locally">
  <img src="https://img.shields.io/badge/AI-not%20required-93a8ff" alt="No AI required">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
    <img src="docs/screenshots/home-light.png" alt="RepoMind home page: 25 repo tools in one place" width="900">
  </picture>
</p>

Open any codebase and understand it, run it, search it, change it safely and document it, without jumping between ten different sites. 30 tools, one interface.

- **No AI guessing.** Every answer comes from reading the code, manifests and git history, and links to the exact file and line.
- **Runs on your machine.** The local server binds to `127.0.0.1`. Nothing is uploaded, and there's no account.
- **Never runs repo code.** RepoMind only reads files and runs fixed inspection commands.
- **Can be self-hosted.** Put it online for public repositories if you like (see [DEPLOY.md](DEPLOY.md)).
- **Works with your AI.** A built-in MCP server gives Claude Code, Cursor or VS Code 32 read-only RepoMind tools.
- Free and open source (MIT).

## Quick start

Needs [Node.js](https://nodejs.org) 22+ and git.

```bash
git clone https://github.com/beingsoham/RepoMind.git
cd RepoMind
npm install
npm run dev
```

Open <http://localhost:5173> and paste a folder path (e.g. `~/Projects/my-app`) or a git URL.

Optional extras (RepoMind tells you when one is missing):
[ripgrep](https://github.com/BurntSushi/ripgrep) for fast search,
[gitleaks](https://github.com/gitleaks/gitleaks) for secret scanning,
[osv-scanner](https://github.com/google/osv-scanner) for vulnerable dependencies.

## The 30 tools

| Category | Tools |
|---|---|
| **Understand** | Repo Overview · File Explorer · Codebase Tour (exports to VS Code CodeTour) · Data Model (Prisma, SQL, Django, SQLAlchemy, Mongoose, TypeORM, Drizzle) |
| **Run & Setup** | Setup Doctor (checks your machine, exact run steps) · Env Var Map |
| **Search** | Code Search (ripgrep) · Symbol Explorer (JS/TS, Python, Go, Rust, Java, Kotlin) |
| **Architecture** | Dependency Graph · Architecture Diagram · API Routes (Express, Fastify, NestJS, Next.js, FastAPI, Flask, Django, Gin, Axum and more) · API Reverse Builder (browser capture → OpenAPI, TypeScript client, Postman, cURL) |
| **Change Safely** | PR Review Pack (one report per change, also a GitHub Action) · Blast Radius (what breaks + which tests to run) · Co-change Map · Architecture Diff · Dead Code · Test Gap Finder (risky files no test covers, with a test skeleton) |
| **History** | Ownership (bus factor, who to ask) · Hotspots |
| **Contribute** | Contributor Hub (tasks, setup steps, who to ask, issue-to-files, CONTRIBUTING.md) · Good First Files · Docs Drift Check |
| **Security** | Repo Trust Check (is this repo safe to open and run?) · Secrets Scan (gitleaks, values always redacted) · Vulnerable Dependencies (osv-scanner, offline by default) |
| **Export** | Context Pack (for any AI chat, secrets stripped) · Docs Generator (README, ARCHITECTURE, SETUP, API) · HTML Report (one offline, script-free file) · MCP Server |

## PR Review Pack and GitHub Action

**Change Safely → PR Review Pack** compares your branch with the main branch and answers "where should a reviewer look?": blast radius, changed files no test reaches, possible secrets in the added lines (never shown), new dependencies (install scripts, look-alike names, URL installs), CI and security-sensitive changes, files that usually change together but didn't, and who should review. It reads git and files only and never runs the change.

Put it on every pull request with the GitHub Action. It posts one comment and keeps it up to date; forks get the same report in the job summary.

```yaml
name: RepoMind review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4          # pin both actions to a commit SHA in real use
        with:
          fetch-depth: 0
      - uses: beingsoham/RepoMind@main
        with:
          fail-on: never                   # or high / medium to fail the job
```

Or from a terminal: `node bin/repomind-review.mjs --repo . --base main` (add `--json`, `--out file.md` or `--fail-on high`).

## Contributor Hub

**Contribute → Contributor Hub** is for someone new to a codebase. Five tabs, all read from the repository and its git history, nothing uploaded:

- **Find a task:** TODO/FIXME notes, files no test reaches, exports with no comment, docs that mention things that no longer exist, and safe first files. Filter by time ("I have 30 minutes"), language and difficulty. Each task has steps. Times are rough guesses.
- **Set up:** fork, clone, install, test, branch, commit, push and open a pull request, with the project's own commands and a checklist for before the pull request.
- **Who to ask:** for any file or folder, the reviewers in `CODEOWNERS` and the people who know it best from git history, with who is still active. It says so when nobody is. It can't see how fast reviews happen, and says that too.
- **From an issue:** paste an issue or stack trace and get the files it points at, with matching lines, tests, how many files depend on each, and who knows it. Keyword matching, not AI.
- **CONTRIBUTING.md:** a draft built from the real setup steps, commands, layout, commit style and reviewers. Nothing invented. Review it before committing.

## Repo Trust Check

Before you open or run someone else's repository (a take-home test, a GitHub project you found), run **Security → Repo Trust Check**. It reads the files, never runs them, and looks for the tricks used in fake job-test repos and supply-chain attacks:

- code that runs on `npm install`, `pip install` or `cargo build`, and **VS Code tasks that run when you open the folder**
- hidden, obfuscated or downloaded code that gets executed, and invisible Unicode ("Trojan Source")
- reading browser data, SSH keys or crypto wallets, and sending secrets to webhooks
- reverse shells, startup persistence, crypto miners and destructive commands
- programs disguised as images, committed binaries, symlinks to outside the repo
- look-alike dependency names, odd lockfile hosts and known-malicious packages (OSV)
- hooks and instructions aimed at AI coding tools (Claude settings, MCP servers, rules files)

Each finding shows the file and line, why it matters and what to do, and the page ends with a safer way to open the repo. "Nothing alarming found" is **not** a guarantee of safety: it's a static check of common attacks.

## API Reverse Builder

Drop in a **HAR file** (DevTools → Network → *Save all as HAR with content*) and get, in your browser:

- an **OpenAPI 3.1** spec (YAML or JSON), with path parameters (`/books/{bookId}`), query parameters, request and response schemas, and auth schemes
- **TypeScript types** and a typed `fetch` **client**
- a **Postman** collection, **cURL** commands and Markdown docs

It's deterministic (no AI) and private: the file is read in the browser tab and never uploaded, tokens, cookies and passwords are never copied into the output, and example values are redacted. Use it on APIs you own, public ones, or ones you have permission to study. Try the built-in sample to see it work.

## Use it from your AI coding tool (MCP)

Open **Export → MCP Server** in the app for a copy-paste setup command, or:

```bash
claude mcp add repomind -- node /path/to/RepoMind/bin/repomind-mcp.mjs --repo /path/to/your/project
```

The MCP server is read-only, fixed to one repository, can't read outside it, and never uses the network.

## Self-host it as a website (optional)

```bash
cp .env.hosted.example .env.hosted   # set DOMAIN and REPOMIND_PUBLIC_HOSTS
docker compose --env-file .env.hosted up -d --build
```

Visitors can analyse **public** repositories on GitHub, GitLab, Codeberg and Bitbucket. Full guide, safety model and costs: [DEPLOY.md](DEPLOY.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local app with hot reload (UI on :5173, API on :4317) |
| `npm run build` | Production UI build into `dist/` |
| `npm start` | Local production server (serves `dist/`) |
| `npm run start:hosted` | Hosted (website) mode |
| `npm run mcp` | MCP server for the current folder |
| `npm test` | All tests (unit, attack and end-to-end) |
| `npm run security` | Semgrep, gitleaks, osv-scanner and npm audit on RepoMind itself |
| `npm run typecheck` | TypeScript |

## Project layout

```
server/
  index.ts         API routes
  config.ts        every environment variable, documented
  repo.ts          open/clone a repo, list files, safe file access
  security.ts      host/origin checks, JSON-only writes, security headers
  session.ts       hosted mode: one anonymous session per visitor
  mcp.ts           the MCP server
  tools/*.ts       one module per analysis tool
web/src/
  tools/registry.ts  every tool & category (drives sidebar, pages, search)
  tools/*.tsx        one page per tool
  pages/, components/, lib/
  site.ts            contact details shown on the Contact page
test/              node:test suites, incl. attack tests and an MCP end-to-end test
```

**Adding a tool:** add an entry to `registry.ts`, a server module in `server/tools/`, a route in `server/index.ts`, a page registered in `web/src/pages/Pages.tsx`, and a test.

## Security

- Local server listens on `127.0.0.1` only. Host/Origin checks block DNS rebinding and cross-site requests. Writes must be JSON.
- Repository paths can't escape the repo, including through symlinks.
- Repository text is untrusted: the UI never injects HTML, the Markdown preview builds elements directly, and the HTML report has a no-script CSP.
- Every `git` command RepoMind runs has `core.fsmonitor`, hooks, external diff drivers and credential helpers switched off, so a hostile `.git/config` in a folder you open can't run code.
- Every push runs Semgrep, gitleaks, osv-scanner and npm audit in CI, plus the test suite.

## Logo

The logo is the letter R drawn as a git graph: a trunk, a loop and a branch, with commits as dots.

| File | Use |
|---|---|
| [`assets/repomind-logo.svg`](assets/repomind-logo.svg) | App icon / favicon |
| [`assets/repomind-wordmark-dark.svg`](assets/repomind-wordmark-dark.svg) | Logo + name, for dark backgrounds |
| [`assets/repomind-wordmark-light.svg`](assets/repomind-wordmark-light.svg) | Logo + name, for light backgrounds |

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); security problems go through [SECURITY.md](SECURITY.md). New to the code? Open RepoMind on its own folder: **Good First Files** and **Codebase Tour** show where to start.

If RepoMind saves you time, a ⭐ on GitHub helps other developers find it.

Developed by **Soham Mokashi**, B.Tech student.

## Credits

[liquid-glass-react](https://github.com/rdev/liquid-glass-react) (MIT), [ripgrep](https://github.com/BurntSushi/ripgrep), [gitleaks](https://github.com/gitleaks/gitleaks), [osv-scanner](https://github.com/google/osv-scanner), [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk), [lucide](https://lucide.dev), [ELK / elkjs](https://github.com/kieler/elkjs) (EPL-2.0, diagram layout), [node-qrcode](https://github.com/soldair/node-qrcode) (MIT, UPI QR), [Caddy](https://caddyserver.com).
