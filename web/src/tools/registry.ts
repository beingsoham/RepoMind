// Single source of truth for every tool and category.
// The sidebar, home page, category pages, search palette and routes are all generated from this file.
import {
  Compass, FolderTree, Route, Database, Network, Boxes, Waypoints, Braces,
  Stethoscope, KeyRound, Search, Radar, GitCompareArrows, Link2, Scissors,
  Users, Flame, FlaskConical, ShieldQuestion, Sprout, FileWarning, HeartHandshake, GitPullRequest, ShieldAlert, Bug, Package, FileText, FileCode2, FileJson, Plug,
  type LucideIcon,
} from "lucide-react";

export type ToolStatus = "ready" | "soon";

export interface Category {
  id: string;
  name: string;
  title: string;
  blurb: string;
  color: string; // css color var
  icon: LucideIcon;
}

export interface Tool {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: LucideIcon;
  status: ToolStatus;
  featured?: boolean;
  keywords?: string;
  /** The tool works without an open repository (its input is a file you give it). */
  noRepo?: boolean;
}

export const categories: Category[] = [
  { id: "understand", name: "Understand", title: "Understand the repo", blurb: "Get the big picture: languages, stack, structure and a guided tour.", color: "var(--color-c-blue)", icon: Compass },
  { id: "run", name: "Run & Setup", title: "Run & setup tools", blurb: "Get any repo running, step by step.", color: "var(--color-c-green)", icon: Stethoscope },
  { id: "search", name: "Search", title: "Search tools", blurb: "Find code, symbols and routes instantly.", color: "var(--color-c-cyan)", icon: Search },
  { id: "architecture", name: "Architecture", title: "Architecture tools", blurb: "See how the pieces connect: imports, layers, APIs and data.", color: "var(--color-c-violet)", icon: Network },
  { id: "change", name: "Change Safely", title: "Change-safely tools", blurb: "Know what you'll break before you edit.", color: "var(--color-c-amber)", icon: Radar },
  { id: "history", name: "History", title: "History & people", blurb: "Who knows this code, and where the action happens.", color: "var(--color-c-orange)", icon: Users },
  { id: "contribute", name: "Contribute", title: "Contributor tools", blurb: "Find something to work on, get set up, and know who to ask.", color: "var(--color-c-lime)", icon: Sprout },
  { id: "security", name: "Security", title: "Security tools", blurb: "Spot leaked secrets and known-vulnerable dependencies.", color: "var(--color-c-rose)", icon: ShieldAlert },
  { id: "export", name: "Export", title: "Export tools", blurb: "Turn the analysis into docs, context packs, reports and an MCP server.", color: "var(--color-c-slate)", icon: Package },
];

export const tools: Tool[] = [
  // Understand
  { id: "overview", name: "Repo Overview", category: "understand", icon: Compass, status: "ready", featured: true,
    description: "Languages, lines of code, tech stack and largest files, with evidence.", keywords: "stats stack languages summary" },
  { id: "file-explorer", name: "File Explorer", category: "understand", icon: FolderTree, status: "ready", featured: true,
    description: "Browse the tree and read any file with line numbers.", keywords: "tree browse files viewer" },
  { id: "tour", name: "Codebase Tour", category: "understand", icon: Waypoints, status: "ready", featured: true,
    description: "A reading order for your first hour: entry points, core files, API, data. Exports to VS Code CodeTour.", keywords: "onboarding reading order" },
  { id: "data-model", name: "Data Model", category: "understand", icon: Database, status: "ready",
    description: "Tables, models and relations from Prisma, SQL, Django, SQLAlchemy, Mongoose, TypeORM and Drizzle.", keywords: "er diagram schema tables" },

  // Run & Setup
  { id: "setup-doctor", name: "Setup Doctor", category: "run", icon: Stethoscope, status: "ready", featured: true,
    description: "What a repo needs and the exact steps to run it (locally it also checks your machine).", keywords: "install run setup versions node python" },
  { id: "env-map", name: "Env Var Map", category: "run", icon: KeyRound, status: "ready", featured: true,
    description: "Every environment variable the code reads, where, and which are undocumented.", keywords: "dotenv environment config" },

  // Search
  { id: "code-search", name: "Code Search", category: "search", icon: Search, status: "ready", featured: true,
    description: "Instant full-text and regex search, powered by ripgrep.", keywords: "grep find text regex" },
  { id: "symbols", name: "Symbol Explorer", category: "search", icon: Braces, status: "ready",
    description: "Every function, class, type and constant, with a jump to its definition.", keywords: "functions classes definitions" },

  // Architecture
  { id: "dependency-graph", name: "Dependency Graph", category: "architecture", icon: Network, status: "ready", featured: true,
    description: "Who imports whom, cycles, hub files and what breaks when a file changes.", keywords: "imports modules cycles" },
  { id: "architecture-diagram", name: "Architecture Diagram", category: "architecture", icon: Boxes, status: "ready", featured: true,
    description: "Interactive diagram of how folders depend on each other. Export as Mermaid.", keywords: "mermaid layers components" },
  { id: "routes", name: "API Routes", category: "architecture", icon: Route, status: "ready", featured: true,
    description: "Every HTTP endpoint with method, path and handler, across 15+ frameworks.", keywords: "endpoints express fastapi rest" },
  { id: "api-reverse-builder", name: "API Reverse Builder", category: "architecture", icon: FileJson, status: "ready", featured: true, noRepo: true,
    description: "Drop in a browser capture (HAR) and get an OpenAPI spec, TypeScript types and client, Postman collection and cURL. Runs in your browser.", keywords: "har openapi swagger reverse engineer postman client network capture mitm" },

  // Change safely
  { id: "blast-radius", name: "Blast Radius", category: "change", icon: Radar, status: "ready", featured: true,
    description: "What depends on this file, and which tests cover it.", keywords: "impact dependents" },
  { id: "pr-review", name: "PR Review Pack", category: "change", icon: GitPullRequest, status: "ready", featured: true,
    description: "One report for a change: blast radius, untested files, secrets in added lines, new dependencies, risky areas and who should review. Also runs as a GitHub Action.", keywords: "pull request review diff github action ci reviewers" },
  { id: "co-change", name: "Co-change Map", category: "change", icon: Link2, status: "ready",
    description: "Files that usually change together, from git history.", keywords: "coupling git history" },
  { id: "arch-diff", name: "Architecture Diff", category: "change", icon: GitCompareArrows, status: "ready",
    description: "New imports, cycles, packages, stack and env vars between two versions.", keywords: "compare commits" },
  { id: "dead-code", name: "Dead Code", category: "change", icon: Scissors, status: "ready",
    description: "Unreachable files, exports nothing imports, and unused packages.", keywords: "unused exports knip" },
  { id: "test-gaps", name: "Test Gap Finder", category: "change", icon: FlaskConical, status: "ready", featured: true,
    description: "Risky files that no test covers: ranked by dependents, change frequency and size, with a test skeleton for each.", keywords: "coverage untested tests missing risk" },

  // History
  { id: "ownership", name: "Ownership", category: "history", icon: Users, status: "ready",
    description: "Who knows each area of the code, and bus-factor risks.", keywords: "blame authors" },
  { id: "hotspots", name: "Hotspots", category: "history", icon: Flame, status: "ready", featured: true,
    description: "Most-changed files: where the important code lives.", keywords: "churn activity" },

  // Contribute
  { id: "contributor-hub", name: "Contributor Hub", category: "contribute", icon: HeartHandshake, status: "ready", featured: true,
    description: "For new contributors: tasks to pick up, exact setup steps, who to ask, which files an issue points at, and a CONTRIBUTING.md draft.", keywords: "newcomer onboarding first pr issue codeowners good first issue help wanted" },
  { id: "first-files", name: "Good First Files", category: "contribute", icon: Sprout, status: "ready", featured: true,
    description: "Small, tested, stable files and TODO notes: a safe place for a first change.", keywords: "beginner newcomer" },
  { id: "docs-drift", name: "Docs Drift Check", category: "contribute", icon: FileWarning, status: "ready",
    description: "Docs that mention scripts, make targets, variables, files or routes that no longer exist.", keywords: "stale readme" },

  // Security
  { id: "trust", name: "Repo Trust Check", category: "security", icon: ShieldQuestion, status: "ready", featured: true,
    description: "Is this repo safe to open and run? Finds install-time and folder-open auto-run, hidden code, credential theft, disguised executables and look-alike dependencies, without running anything.", keywords: "malware safe untrusted take-home job test supply chain postinstall vscode" },
  { id: "secrets", name: "Secrets Scan", category: "security", icon: ShieldAlert, status: "ready", featured: true,
    description: "Committed API keys, tokens, private keys and .env files, in files or git history.", keywords: "gitleaks leaks keys" },
  { id: "vulns", name: "Vulnerable Dependencies", category: "security", icon: Bug, status: "ready", featured: true,
    description: "Known vulnerabilities in your locked package versions, checked offline.", keywords: "cve osv audit" },

  // Export
  { id: "context-pack", name: "Context Pack", category: "export", icon: Package, status: "ready", featured: true,
    description: "The repo's facts and most relevant code in one file, sized for any AI chat. Secrets stripped.", keywords: "prompt llm repomix" },
  { id: "docs-generator", name: "Docs Generator", category: "export", icon: FileText, status: "ready",
    description: "README, ARCHITECTURE (with diagram), SETUP and API docs from verified facts only.", keywords: "markdown documentation" },
  { id: "html-report", name: "HTML Report", category: "export", icon: FileCode2, status: "ready", featured: true,
    description: "The whole analysis as one shareable, offline HTML file. No scripts, safe to send.", keywords: "share report" },
  { id: "mcp-server", name: "MCP Server", category: "export", icon: Plug, status: "ready", featured: true,
    description: "Give Claude Code, Cursor or VS Code 26 read-only RepoMind tools for this repo.", keywords: "model context protocol agent" },
];

export const toolById = (id: string) => tools.find((t) => t.id === id);
export const categoryById = (id: string) => categories.find((c) => c.id === id);
export const toolsIn = (categoryId: string) => tools.filter((t) => t.category === categoryId);
export const readyCount = tools.filter((t) => t.status === "ready").length;
