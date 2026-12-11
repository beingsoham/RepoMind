# RepoMind

**Every repo tool. One place. On your machine.**

Open any codebase (a local folder or a git URL) and understand it, run it, search it and document it, without jumping between ten different sites.

- **100% local.** The server binds to `127.0.0.1`. Nothing is uploaded.
- **Never runs repo code.** RepoMind only reads files and runs fixed `--version` checks.
- **No AI guessing.** Deterministic parsing; every fact links to a real file and line.
- **Free & open source** (MIT).

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:5173 and paste a folder path (e.g. `~/Projects/my-app`) or a git URL.

## Tools

| Status | Tool | What it does |
|---|---|---|
| ✅ | Repo Overview | Languages, lines of code, tech stack (with evidence), largest files |
| ✅ | File Explorer | Tree + file viewer with line links |
| ✅ | Setup Doctor | Checks your machine against the repo and gives exact run steps |
| ✅ | Env Var Map | Every env var the code reads, where, and which are undocumented |
| ✅ | Code Search | ripgrep-powered full-text / regex search |
| 🔜 | Codebase Tour, Data Model, Symbol Explorer, Dependency Graph, Architecture Diagram, API Routes, Blast Radius, Co-change Map, Architecture Diff, Dead Code, Ownership, Hotspots, Good First Files, Docs Drift, Secrets Scan, Vulnerable Dependencies, Context Pack, Docs Generator, HTML Report, MCP Server | See `web/src/tools/registry.ts` |

## Project layout

```
server/            Express API (127.0.0.1:4317)
  repo.ts          open/clone a repo, list files, safe file access
  tools/*.ts       one module per analysis tool
web/src/
  tools/registry.ts  every tool & category (drives sidebar, pages, search)
  tools/*.tsx        one UI component per tool
  pages/, components/
```

**Adding a tool:** add an entry to `registry.ts`, a server module in `server/tools/`, a route in `server/index.ts`, and a component registered in `web/src/pages/Pages.tsx`.

## Credits

- Hero glass effect: [liquid-glass-react](https://github.com/rdev/liquid-glass-react) (MIT). Full refraction in Chromium browsers; others get a frosted blur.
- Search: [ripgrep](https://github.com/BurntSushi/ripgrep) if installed, built-in fallback otherwise.
