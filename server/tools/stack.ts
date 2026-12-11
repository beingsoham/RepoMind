// Detect the tech stack from manifests and config files. Every detection carries its evidence file.
import { getRepo, readText } from "../repo.ts";

export interface Tech { name: string; category: string; evidence: string; version?: string }

// dependency name -> [display name, category]
const NPM: Record<string, [string, string]> = {
  react: ["React", "Frontend"], next: ["Next.js", "Framework"], vue: ["Vue", "Frontend"], nuxt: ["Nuxt", "Framework"],
  svelte: ["Svelte", "Frontend"], "@sveltejs/kit": ["SvelteKit", "Framework"], "@angular/core": ["Angular", "Frontend"],
  "solid-js": ["Solid", "Frontend"], astro: ["Astro", "Framework"], "react-native": ["React Native", "Mobile"], expo: ["Expo", "Mobile"],
  electron: ["Electron", "Desktop"], "@tauri-apps/api": ["Tauri", "Desktop"],
  express: ["Express", "Backend"], fastify: ["Fastify", "Backend"], koa: ["Koa", "Backend"], hono: ["Hono", "Backend"],
  "@nestjs/core": ["NestJS", "Backend"], "socket.io": ["Socket.IO", "Realtime"], ws: ["ws (WebSockets)", "Realtime"],
  graphql: ["GraphQL", "API"], "@apollo/server": ["Apollo Server", "API"], "@trpc/server": ["tRPC", "API"],
  prisma: ["Prisma", "Database"], "@prisma/client": ["Prisma", "Database"], "drizzle-orm": ["Drizzle", "Database"],
  mongoose: ["MongoDB (Mongoose)", "Database"], mongodb: ["MongoDB", "Database"], pg: ["PostgreSQL", "Database"],
  mysql2: ["MySQL", "Database"], sqlite3: ["SQLite", "Database"], "better-sqlite3": ["SQLite", "Database"],
  sequelize: ["Sequelize", "Database"], typeorm: ["TypeORM", "Database"], redis: ["Redis", "Database"], ioredis: ["Redis", "Database"],
  "@supabase/supabase-js": ["Supabase", "Service"], firebase: ["Firebase", "Service"], "firebase-admin": ["Firebase", "Service"],
  stripe: ["Stripe", "Service"], "@aws-sdk/client-s3": ["AWS S3", "Service"], openai: ["OpenAI API", "AI"],
  "@anthropic-ai/sdk": ["Anthropic API", "AI"], langchain: ["LangChain", "AI"], bullmq: ["BullMQ", "Queue"],
  tailwindcss: ["Tailwind CSS", "Styling"], "styled-components": ["styled-components", "Styling"], sass: ["Sass", "Styling"],
  vite: ["Vite", "Build"], webpack: ["webpack", "Build"], esbuild: ["esbuild", "Build"], turbo: ["Turborepo", "Build"],
  typescript: ["TypeScript", "Language"], jest: ["Jest", "Testing"], vitest: ["Vitest", "Testing"], mocha: ["Mocha", "Testing"],
  "@playwright/test": ["Playwright", "Testing"], cypress: ["Cypress", "Testing"], eslint: ["ESLint", "Tooling"],
  prettier: ["Prettier", "Tooling"], "@biomejs/biome": ["Biome", "Tooling"], zod: ["Zod", "Validation"],
  "next-auth": ["NextAuth", "Auth"], passport: ["Passport", "Auth"], jsonwebtoken: ["JWT", "Auth"], "@clerk/nextjs": ["Clerk", "Auth"],
};

const PY: Record<string, [string, string]> = {
  django: ["Django", "Backend"], flask: ["Flask", "Backend"], fastapi: ["FastAPI", "Backend"], starlette: ["Starlette", "Backend"],
  sqlalchemy: ["SQLAlchemy", "Database"], psycopg2: ["PostgreSQL", "Database"], "psycopg2-binary": ["PostgreSQL", "Database"],
  psycopg: ["PostgreSQL", "Database"], pymongo: ["MongoDB", "Database"], redis: ["Redis", "Database"], celery: ["Celery", "Queue"],
  pandas: ["pandas", "Data"], numpy: ["NumPy", "Data"], torch: ["PyTorch", "ML"], tensorflow: ["TensorFlow", "ML"],
  "scikit-learn": ["scikit-learn", "ML"], transformers: ["Transformers", "ML"], pytest: ["pytest", "Testing"],
  pydantic: ["Pydantic", "Validation"], streamlit: ["Streamlit", "Frontend"], openai: ["OpenAI API", "AI"], anthropic: ["Anthropic API", "AI"],
  langchain: ["LangChain", "AI"], requests: ["requests", "HTTP"], httpx: ["httpx", "HTTP"], uvicorn: ["Uvicorn", "Server"], gunicorn: ["Gunicorn", "Server"],
};

const GO: Record<string, [string, string]> = {
  "github.com/gin-gonic/gin": ["Gin", "Backend"], "github.com/labstack/echo": ["Echo", "Backend"],
  "github.com/gofiber/fiber": ["Fiber", "Backend"], "github.com/go-chi/chi": ["chi", "Backend"],
  "gorm.io/gorm": ["GORM", "Database"], "github.com/jackc/pgx": ["PostgreSQL", "Database"],
  "github.com/redis/go-redis": ["Redis", "Database"], "github.com/spf13/cobra": ["Cobra", "CLI"],
  "github.com/charmbracelet/bubbletea": ["Bubble Tea", "TUI"],
};

const RUST: Record<string, [string, string]> = {
  tokio: ["Tokio", "Runtime"], axum: ["Axum", "Backend"], "actix-web": ["Actix Web", "Backend"], rocket: ["Rocket", "Backend"],
  serde: ["Serde", "Serialization"], sqlx: ["SQLx", "Database"], diesel: ["Diesel", "Database"], clap: ["clap", "CLI"],
  ratatui: ["Ratatui", "TUI"], tauri: ["Tauri", "Desktop"], reqwest: ["reqwest", "HTTP"], bevy: ["Bevy", "Game"],
};

const FILE_SIGNALS: [RegExp, string, string][] = [
  [/(^|\/)Dockerfile$/, "Docker", "DevOps"],
  [/(^|\/)(docker-)?compose\.ya?ml$/, "Docker Compose", "DevOps"],
  [/^\.github\/workflows\/.+\.ya?ml$/, "GitHub Actions", "CI/CD"],
  [/^\.gitlab-ci\.yml$/, "GitLab CI", "CI/CD"],
  [/^vercel\.json$/, "Vercel", "Hosting"],
  [/^netlify\.toml$/, "Netlify", "Hosting"],
  [/^fly\.toml$/, "Fly.io", "Hosting"],
  [/(^|\/)k8s\/|(^|\/)helm\/|Chart\.yaml$/, "Kubernetes", "DevOps"],
  [/\.tf$/, "Terraform", "DevOps"],
  [/(^|\/)schema\.prisma$/, "Prisma", "Database"],
  [/^Makefile$/, "Make", "Build"],
  [/(^|\/)pubspec\.yaml$/, "Flutter / Dart", "Mobile"],
  [/(^|\/)build\.gradle(\.kts)?$/, "Gradle", "Build"],
  [/(^|\/)pom\.xml$/, "Maven", "Build"],
  [/(^|\/)AndroidManifest\.xml$/, "Android", "Mobile"],
];

function add(out: Map<string, Tech>, t: Tech) {
  if (!out.has(t.name)) out.set(t.name, t);
}

// Skip example/fixture manifests so they don't pollute the stack.
const isExampleDir = (p: string) => /(^|\/)(examples?|fixtures?|test-data|testdata|samples?)\//.test(p);

export async function stack() {
  const repo = getRepo();
  const out = new Map<string, Tech>();
  const manifests: string[] = [];

  for (const f of repo.files) {
    const p = f.path;
    if (isExampleDir(p)) continue;
    const base = p.split("/").pop()!;

    if (base === "package.json") {
      manifests.push(p);
      const text = await readText(p);
      try {
        const pkg = JSON.parse(text ?? "{}");
        const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
        add(out, { name: "Node.js", category: "Runtime", evidence: p });
        for (const [dep, version] of Object.entries(deps)) {
          const hit = NPM[dep];
          if (hit) add(out, { name: hit[0], category: hit[1], evidence: p, version: String(version) });
        }
      } catch { /* malformed manifest: skip */ }
    } else if (base === "requirements.txt" || base === "pyproject.toml" || base === "Pipfile" || base === "setup.py") {
      manifests.push(p);
      add(out, { name: "Python", category: "Runtime", evidence: p });
      const text = (await readText(p))?.toLowerCase() ?? "";
      for (const [dep, [name, cat]] of Object.entries(PY)) {
        if (new RegExp(`(^|[\\s"'\\[,])${dep.replace(/[-.]/g, "[-_.]")}\\s*([<>=~!\\[;"',]|$)`, "m").test(text)) {
          add(out, { name, category: cat, evidence: p });
        }
      }
    } else if (base === "go.mod") {
      manifests.push(p);
      const text = (await readText(p)) ?? "";
      add(out, { name: "Go", category: "Runtime", evidence: p, version: text.match(/^go\s+([\d.]+)/m)?.[1] });
      for (const [mod, [name, cat]] of Object.entries(GO)) if (text.includes(mod)) add(out, { name, category: cat, evidence: p });
    } else if (base === "Cargo.toml") {
      manifests.push(p);
      const text = (await readText(p)) ?? "";
      add(out, { name: "Rust", category: "Runtime", evidence: p });
      for (const [crate, [name, cat]] of Object.entries(RUST)) {
        if (new RegExp(`^\\s*${crate}\\s*=`, "m").test(text)) add(out, { name, category: cat, evidence: p });
      }
    } else if (base === "Gemfile") {
      manifests.push(p);
      add(out, { name: "Ruby", category: "Runtime", evidence: p });
      if (/['"]rails['"]/.test((await readText(p)) ?? "")) add(out, { name: "Ruby on Rails", category: "Framework", evidence: p });
    } else if (base === "composer.json") {
      manifests.push(p);
      add(out, { name: "PHP", category: "Runtime", evidence: p });
      if (((await readText(p)) ?? "").includes("laravel/framework")) add(out, { name: "Laravel", category: "Framework", evidence: p });
    }

    for (const [re, name, cat] of FILE_SIGNALS) if (re.test(p)) add(out, { name, category: cat, evidence: p });
  }

  return { technologies: [...out.values()], manifests };
}
