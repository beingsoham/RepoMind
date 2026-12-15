# Contributing to RepoMind

Thanks for helping! Bug reports, ideas, docs fixes and new tools are all welcome.

## Run it locally

```bash
git clone https://github.com/beingsoham/RepoMind.git
cd RepoMind
npm install
npm run dev        # UI on http://localhost:5173, API on 127.0.0.1:4317
```

Optional tools RepoMind uses when they're installed: `ripgrep`, `gitleaks`, `osv-scanner`.

## Before you open a pull request

```bash
npm test           # unit, attack and end-to-end tests
npm run typecheck
npm run security   # Semgrep, gitleaks, osv-scanner, npm audit (CI runs these too)
```

Keep pull requests small and focused on one change. Describe what you changed and how you tested it.

## Ground rules

These keep RepoMind trustworthy, so pull requests that break them can't be merged:

1. **Never run the analysed repository's code.** Read files and run fixed inspection commands only. No installs, builds or scripts from the target repo.
2. **No AI in the core.** Every answer comes from reading code, manifests and git history, and points to a file and line. (AI tools can use RepoMind through its MCP server.)
3. **Local-first.** Nothing leaves the user's machine unless they explicitly ask (cloning a URL, an online vulnerability lookup).
4. **Repository text is untrusted.** Never render it as HTML; resolve paths with `safePath`.

`CLAUDE.md` has the same rules plus security guidelines, for AI coding assistants.

## Adding a tool

1. An entry in `web/src/tools/registry.ts`
2. A server module in `server/tools/`
3. A route in `server/index.ts` (and an MCP tool in `server/mcp.ts` if it's useful to AI tools)
4. A page in `web/src/tools/`, registered in `web/src/pages/Pages.tsx`
5. A test in `test/`

## Finding something to work on

Look for issues labelled **good first issue**, or open RepoMind on its own folder and try **Good First Files** and **Codebase Tour**.

## Code of conduct

Be kind and constructive. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
