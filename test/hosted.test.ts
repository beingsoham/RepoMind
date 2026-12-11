// Hosted (public website) mode: sessions, URL rules, host checks, limits and disabled local features.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_MODE = "hosted";
process.env.REPOMIND_PUBLIC_HOSTS = "repomind.example";
process.env.REPOMIND_RATE_OPEN = "6";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { app } = await import("../server/index.ts");
const { __setCloner, parseHostedUrl } = await import("../server/repo.ts");

const fixtures: Record<string, string> = {};
let server: http.Server;
let port = 0;
let clones = 0;

async function makeRepo(name: string, files: Record<string, string>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `repomind-hosted-${name}-`));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  execFileSync("git", ["-C", dir, "init", "-q"]);
  execFileSync("git", ["-C", dir, "add", "-A"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);
  return dir;
}

function request(method: string, url: string, opts: { cookie?: string; body?: unknown; host?: string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; body: any; cookie?: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const data = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = http.request({
      host: "127.0.0.1", port, method, path: url,
      headers: { host: opts.host ?? "repomind.example", ...(data && { "content-type": "application/json", "content-length": String(Buffer.byteLength(data)) }), ...(opts.cookie && { cookie: opts.cookie }), ...opts.headers },
    }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: raw ? JSON.parse(raw) : null, cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

before(async () => {
  fixtures["acme/alpha"] = await makeRepo("alpha", { "package.json": JSON.stringify({ dependencies: { express: "4" } }), "src/a.js": `app.get("/alpha", h);` });
  fixtures["acme/beta"] = await makeRepo("beta", { "Cargo.toml": "[package]\nname='beta'", "src/main.rs": "fn main() {}" });
  // Replace the network clone with a local clone of the matching fixture.
  __setCloner(async (url, dest) => {
    clones++;
    const key = url.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
    if (!fixtures[key]) throw Object.assign(new Error("repository not found"), { stderr: "remote: Repository not found." });
    execFileSync("git", ["clone", "-q", fixtures[key], dest]);
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  port = (server.address() as any).port;
});
after(async () => { server.close(); for (const d of Object.values(fixtures)) await fs.rm(d, { recursive: true, force: true }); });

test("info reports hosted mode and allowed git hosts, never the data folder", async () => {
  const r = await request("GET", "/api/info");
  assert.equal(r.body.mode, "hosted");
  assert.deepEqual(r.body.gitHosts, ["github.com", "gitlab.com", "codeberg.org", "bitbucket.org"]);
  assert.equal(r.body.dataDir, null);
});

test("only the configured domain (and localhost) may be used as Host", async () => {
  assert.equal((await request("GET", "/api/info", { host: "evil.example" })).status, 403);
  assert.equal((await request("GET", "/api/info", { host: "localhost:4317" })).status, 200);
  assert.equal((await request("GET", "/api/info", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await request("GET", "/api/info", { headers: { origin: "https://repomind.example" } })).status, 200);
});

test("URL rules: public https repos on allowed hosts only", () => {
  assert.equal(parseHostedUrl("https://github.com/acme/alpha").url, "https://github.com/acme/alpha.git");
  assert.equal(parseHostedUrl("https://www.github.com/acme/alpha.git/").label, "acme/alpha");
  for (const bad of ["/home/me/project", "http://github.com/a/b", "https://user:pw@github.com/a/b", "https://evil.example/a/b",
    "https://github.com:8443/a/b", "https://github.com/a", "https://github.com/a/b/tree/main", "git@github.com:a/b.git", "https://github.com/../b"]) {
    assert.throws(() => parseHostedUrl(bad), undefined, bad);
  }
});

test("sessions are isolated: each visitor sees only the repo they opened", async () => {
  const a = await request("GET", "/api/repo");
  const b = await request("GET", "/api/repo");
  assert.ok(a.cookie && b.cookie && a.cookie !== b.cookie);
  assert.equal(a.body, null);

  const openA = await request("POST", "/api/repo/open", { cookie: a.cookie, body: { input: "https://github.com/acme/alpha" } });
  assert.equal(openA.status, 200);
  assert.equal(openA.body.root, "acme/alpha", "shown as owner/name: server paths are never revealed");
  assert.equal((await request("GET", "/api/repo", { cookie: b.cookie })).body, null, "B still has nothing open");

  await request("POST", "/api/repo/open", { cookie: b.cookie, body: { input: "https://github.com/acme/beta" } });
  const stackA = await request("GET", "/api/tools/stack", { cookie: a.cookie });
  const stackB = await request("GET", "/api/tools/stack", { cookie: b.cookie });
  assert.ok(stackA.body.technologies.some((t: any) => t.name === "Express"));
  assert.ok(stackB.body.technologies.some((t: any) => t.name === "Rust"));
  assert.ok(!stackB.body.technologies.some((t: any) => t.name === "Express"));
});

test("the same repo is cloned once and shared between visitors", async () => {
  const before = clones;
  const c = await request("GET", "/api/repo");
  await request("POST", "/api/repo/open", { cookie: c.cookie, body: { input: "https://github.com/acme/alpha" } });
  assert.equal(clones, before, "reused the existing clone");
});

test("local paths, private or missing repos get clear errors", async () => {
  const s = await request("GET", "/api/repo");
  const local = await request("POST", "/api/repo/open", { cookie: s.cookie, body: { input: "/etc" } });
  assert.equal(local.status, 400);
  assert.match(local.body.error, /public repository/);
  const missing = await request("POST", "/api/repo/open", { cookie: s.cookie, body: { input: "https://github.com/acme/nope" } });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /private/);
});

test("session cookie is HttpOnly and SameSite=Lax", async () => {
  const r = await request("GET", "/api/repo");
  const raw = r.headers["set-cookie"]![0];
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Lax/);
});

test("local-only features are disabled", async () => {
  const s = await request("GET", "/api/repo");
  assert.deepEqual((await request("GET", "/api/recent", { cookie: s.cookie })).body, []);
  assert.equal((await request("DELETE", "/api/recent", { cookie: s.cookie, body: {} })).status, 403);
  assert.equal((await request("GET", "/api/tools/mcp/config", { cookie: s.cookie })).status, 403);
  await request("POST", "/api/repo/open", { cookie: s.cookie, body: { input: "https://github.com/acme/alpha" } });
  assert.equal((await request("POST", "/api/tools/vulns/scan", { cookie: s.cookie, body: { mode: "online" } })).status, 403);
  const setup = await request("GET", "/api/tools/setup", { cookie: s.cookie });
  assert.ok(setup.body.checks.every((c: any) => c.status === "info"), "no checks of the server's own tools");
});

test("opening repos is rate limited per client", async () => {
  const s = await request("GET", "/api/repo");
  let last = 0;
  const statuses: number[] = [];
  for (let i = 0; i < 8; i++) statuses.push((await request("POST", "/api/repo/open", { cookie: s.cookie, body: { input: "https://github.com/acme/alpha" } })).status);
  last = statuses[statuses.length - 1];
  assert.equal(last, 429, statuses.join(","));
});
