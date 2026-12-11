// Setup Doctor: work out how to run a repo, check this machine, and produce exact steps.
// Only reads files and runs fixed `--version` commands. Never runs anything from the repo.
import { CONFIG } from "../config.ts";
import { getRepo, hasFile, readText, tryVersion } from "../repo.ts";
import { envMap } from "./env.ts";

type Status = "ok" | "warn" | "fail" | "info";
export interface Check { label: string; status: Status; detail: string; evidence?: string }
export interface Step { title: string; commands: string[]; note?: string }

function major(v: string | null | undefined) {
  const m = v?.match(/(\d+)(?:\.(\d+))?/);
  return m ? { major: Number(m[1]), minor: Number(m[2] ?? 0) } : null;
}

/** Rough range check. Good enough for "you need Node 20, you have 18". */
function satisfies(installed: string, required: string): boolean | null {
  const have = major(installed);
  const req = major(required);
  if (!have || !req) return null;
  const r = required.trim();
  if (/^>=?/.test(r)) return have.major > req.major || (have.major === req.major && have.minor >= req.minor);
  if (/^\^/.test(r) || /^\d+(\.x)?$/.test(r) || /^\d+$/.test(r)) return have.major === req.major && (have.minor >= req.minor || !/\./.test(r));
  if (/^~/.test(r)) return have.major === req.major && have.minor === req.minor;
  if (/^\d+\.\d+/.test(r)) return have.major === req.major && have.minor >= req.minor;
  return null;
}

function versionCheck(tool: string, installed: string | null, required: string | undefined, evidence?: string): Check {
  // Hosted: the server's tools say nothing about the visitor's machine, so list the requirement only.
  if (CONFIG.hosted) return { label: tool, status: "info", detail: required ? `Needs ${required}.` : "Any recent version.", evidence };
  if (!installed) {
    return { label: tool, status: "fail", detail: required ? `Not installed. Needs ${required}.` : "Not installed.", evidence };
  }
  if (!required) return { label: tool, status: "ok", detail: `Installed: ${installed}. No version pinned by the repo.` };
  const ok = satisfies(installed, required);
  if (ok === false) return { label: tool, status: "fail", detail: `Needs ${required}, you have ${installed}.`, evidence };
  if (ok === null) return { label: tool, status: "warn", detail: `Needs ${required}, you have ${installed}. Check manually.`, evidence };
  return { label: tool, status: "ok", detail: `Needs ${required}, you have ${installed}.`, evidence };
}

const pickScript = (scripts: Record<string, string>, names: string[]) => names.find((n) => scripts[n]);

export async function setupDoctor() {
  const repo = getRepo();
  const checks: Check[] = [];
  const steps: Step[] = [];
  const kinds: string[] = [];

  // ---------- Node ----------
  if (hasFile("package.json")) {
    kinds.push("Node.js");
    let pkg: any = {};
    try { pkg = JSON.parse((await readText("package.json")) ?? "{}"); } catch {}
    const nvmrc = hasFile(".nvmrc") ? ".nvmrc" : hasFile(".node-version") ? ".node-version" : undefined;
    const pinned = nvmrc ? (await readText(nvmrc))?.trim() : undefined;
    const required = pinned || pkg.engines?.node;
    checks.push(versionCheck("Node.js", await tryVersion("node", ["--version"]), required, nvmrc ?? (pkg.engines?.node ? "package.json → engines.node" : undefined)));

    const pm =
      hasFile("pnpm-lock.yaml") ? "pnpm" :
      hasFile("yarn.lock") ? "yarn" :
      hasFile("bun.lockb") || hasFile("bun.lock") ? "bun" : "npm";
    const pmField = typeof pkg.packageManager === "string" ? pkg.packageManager.split("@") : null;
    const pmName = pmField?.[0] || pm;
    checks.push(versionCheck(pmName, await tryVersion(pmName, ["--version"]), pmField?.[1], pmField ? "package.json → packageManager" : `lockfile for ${pm}`));

    const install = pmName === "npm" ? (hasFile("package-lock.json") ? "npm ci" : "npm install") : `${pmName} install`;
    steps.push({ title: "Install dependencies", commands: [install] });

    const scripts: Record<string, string> = pkg.scripts ?? {};
    const runName = pmName === "npm" ? "npm run" : pmName;
    const dev = pickScript(scripts, ["dev", "start:dev", "develop", "serve", "start"]);
    if (pickScript(scripts, ["db:migrate", "migrate", "prisma:migrate"])) {
      const m = pickScript(scripts, ["db:migrate", "migrate", "prisma:migrate"])!;
      steps.push({ title: "Run database migrations", commands: [`${runName} ${m}`], note: scripts[m] });
    } else if (hasFile("prisma/schema.prisma")) {
      steps.push({ title: "Set up the database schema", commands: ["npx prisma migrate dev"], note: "Prisma schema found at prisma/schema.prisma" });
    }
    if (dev) steps.push({ title: "Start the app", commands: [`${runName} ${dev}`], note: scripts[dev] });
    const test = pickScript(scripts, ["test", "test:unit"]);
    if (test) steps.push({ title: "Run the tests (optional)", commands: [`${runName} ${test}`], note: scripts[test] });
    if (!dev && Object.keys(scripts).length) {
      checks.push({ label: "Start script", status: "warn", detail: `No dev/start script. Available: ${Object.keys(scripts).join(", ")}`, evidence: "package.json" });
    }
  }

  // ---------- Python ----------
  const pyManifest = ["pyproject.toml", "requirements.txt", "Pipfile", "setup.py"].find(hasFile);
  if (pyManifest) {
    kinds.push("Python");
    const pinned = hasFile(".python-version") ? (await readText(".python-version"))?.trim() : undefined;
    const pyproject = hasFile("pyproject.toml") ? (await readText("pyproject.toml")) ?? "" : "";
    const requiresPy = pyproject.match(/requires-python\s*=\s*["']([^"']+)["']/)?.[1];
    checks.push(versionCheck("Python", await tryVersion("python3", ["--version"]), pinned || requiresPy, pinned ? ".python-version" : requiresPy ? "pyproject.toml" : undefined));

    const venv = { title: "Create a virtual environment", commands: ["python3 -m venv .venv", "source .venv/bin/activate"] };
    if (hasFile("uv.lock")) {
      checks.push(versionCheck("uv", await tryVersion("uv", ["--version"]), undefined, "uv.lock"));
      steps.push({ title: "Install dependencies", commands: ["uv sync"] });
    } else if (hasFile("poetry.lock")) {
      checks.push(versionCheck("Poetry", await tryVersion("poetry", ["--version"]), undefined, "poetry.lock"));
      steps.push({ title: "Install dependencies", commands: ["poetry install"] });
    } else if (hasFile("Pipfile")) {
      steps.push({ title: "Install dependencies", commands: ["pipenv install"] });
    } else if (hasFile("requirements.txt")) {
      steps.push(venv, { title: "Install dependencies", commands: ["pip install -r requirements.txt"] });
    } else {
      steps.push(venv, { title: "Install the project", commands: ["pip install -e ."] });
    }
    if (hasFile("manage.py")) steps.push({ title: "Migrate and start (Django)", commands: ["python manage.py migrate", "python manage.py runserver"] });
    else {
      const entry = ["main.py", "app.py", "src/main.py", "app/main.py", "run.py", "server.py"].find(hasFile);
      if (entry) {
        const src = (await readText(entry)) ?? "";
        if (/FastAPI\(/.test(src)) steps.push({ title: "Start the app (FastAPI)", commands: [`uvicorn ${entry.replace(/\.py$/, "").replace(/\//g, ".")}:app --reload`], note: `FastAPI app in ${entry}` });
        else if (/Flask\(/.test(src)) steps.push({ title: "Start the app (Flask)", commands: [`flask --app ${entry} run`] });
        else steps.push({ title: "Start the app", commands: [`python ${entry}`] });
      }
    }
    if (repo.files.some((f) => /(^|\/)(tests?\/|test_.*\.py$|.*_test\.py$)/.test(f.path))) steps.push({ title: "Run the tests (optional)", commands: ["pytest"] });
  }

  // ---------- Go ----------
  if (hasFile("go.mod")) {
    kinds.push("Go");
    const goVer = ((await readText("go.mod")) ?? "").match(/^go\s+([\d.]+)/m)?.[1];
    checks.push(versionCheck("Go", await tryVersion("go", ["version"]), goVer ? `>=${goVer}` : undefined, "go.mod"));
    steps.push({ title: "Download modules", commands: ["go mod download"] });
    const mains = repo.files.filter((f) => /(^|\/)main\.go$/.test(f.path)).map((f) => f.path);
    const cmd = mains.includes("main.go") ? "go run ." : mains[0] ? `go run ./${mains[0].replace(/\/main\.go$/, "")}` : "go build ./...";
    steps.push({ title: "Start the app", commands: [cmd], note: mains.length > 1 ? `Other entry points: ${mains.slice(0, 5).join(", ")}` : undefined });
    steps.push({ title: "Run the tests (optional)", commands: ["go test ./..."] });
  }

  // ---------- Rust ----------
  if (hasFile("Cargo.toml")) {
    kinds.push("Rust");
    const tc = hasFile("rust-toolchain.toml") ? "rust-toolchain.toml" : hasFile("rust-toolchain") ? "rust-toolchain" : undefined;
    const pinned = tc ? ((await readText(tc)) ?? "").match(/(\d+\.\d+(\.\d+)?|stable|nightly|beta)/)?.[1] : undefined;
    checks.push(versionCheck("Rust (cargo)", await tryVersion("cargo", ["--version"]), pinned && /\d/.test(pinned) ? `>=${pinned}` : undefined, tc));
    steps.push({ title: "Build and run", commands: ["cargo run"] }, { title: "Run the tests (optional)", commands: ["cargo test"] });
  }

  // ---------- Services (Docker Compose) ----------
  const compose = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"].find(hasFile);
  const services: string[] = [];
  if (compose) {
    const text = (await readText(compose)) ?? "";
    for (const m of text.matchAll(/^\s*image:\s*["']?([^\s"'#]+)/gm)) services.push(m[1]);
    checks.push(versionCheck("Docker", await tryVersion("docker", ["--version"]), undefined, compose));
    steps.unshift({
      title: "Start backing services",
      commands: ["docker compose up -d"],
      note: services.length ? `Images: ${services.join(", ")}` : `Defined in ${compose}`,
    });
  } else if (hasFile("Dockerfile")) {
    checks.push({ label: "Docker", status: "info", detail: "A Dockerfile exists. You can also run the app in a container.", evidence: "Dockerfile" });
  }

  // ---------- Environment variables ----------
  const env = await envMap();
  const example = env.exampleFiles.find((p) => !p.includes("/")) ?? env.exampleFiles[0];
  const configVars = env.variables.filter((v) => !v.provided);
  if (configVars.length && !env.usesDotenv) {
    checks.push({
      label: "Environment variables",
      status: "info",
      detail: `Reads ${configVars.length} optional variable(s) from the environment (no .env loader found): ${configVars.slice(0, 6).map((v) => v.name).join(", ")}${configVars.length > 6 ? "…" : ""}`,
    });
  } else if (configVars.length) {
    if (env.missingFromExample.length) {
      checks.push({
        label: "Environment variables",
        status: "warn",
        detail: `${env.missingFromExample.length} variable(s) are read by the code but not in any .env example: ${env.missingFromExample.slice(0, 8).join(", ")}${env.missingFromExample.length > 8 ? "…" : ""}`,
      });
    } else {
      checks.push({ label: "Environment variables", status: "ok", detail: `All ${env.variables.length} variables the code reads are documented.` });
    }
    const envStep: Step = example
      ? { title: "Create your .env file", commands: [`cp ${example} ${example.replace(/[^/]+$/, ".env")}`], note: "Then fill in the values." }
      : { title: "Create your .env file", commands: ["touch .env"], note: `Add: ${env.variables.filter((v) => !v.provided).map((v) => v.name).slice(0, 10).join(", ")}` };
    if (env.missingFromExample.length && example) envStep.note += ` Also add: ${env.missingFromExample.slice(0, 10).join(", ")}`;
    const installIdx = steps.findIndex((s) => /^Install/.test(s.title));
    steps.splice(installIdx >= 0 ? installIdx + 1 : 0, 0, envStep);
  }

  if (!kinds.length) {
    checks.push({ label: "Project type", status: "warn", detail: "No package.json, pyproject.toml, requirements.txt, go.mod or Cargo.toml at the repo root." });
  }

  const readme = repo.files.find((f) => /^readme(\.\w+)?$/i.test(f.path))?.path;
  return { kinds, checks, steps, services, readme };
}
