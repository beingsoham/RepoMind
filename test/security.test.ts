// Attack tests for the local API. Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { app } = await import("../server/index.ts");

let server: http.Server;
let port = 0;
let fixture = "";

function request(method: string, url: string, opts: { headers?: Record<string, string>; body?: unknown } = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: any }>((resolve, reject) => {
    const data = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { host: `localhost:${port}`, ...(data && { "content-type": "application/json" }), ...opts.headers } },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: raw ? JSON.parse(raw) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const open = (input: string) => request("POST", "/api/repo/open", { body: { input } });

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  port = (server.address() as any).port;
  fixture = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-fixture-"));
  await fs.writeFile(path.join(fixture, "hello.txt"), "hello\n");
  await fs.writeFile(path.join(fixture, "package.json"), JSON.stringify({ name: "x", scripts: { dev: "vite" } }));
  await fs.symlink("/etc/hostname", path.join(fixture, "escape-link"));
});

after(async () => {
  server.close();
  await fs.rm(fixture, { recursive: true, force: true });
  await fs.rm(process.env.REPOMIND_DATA_DIR!, { recursive: true, force: true });
});

test("DNS rebinding: foreign Host header is rejected", async () => {
  const r = await request("GET", "/api/repo", { headers: { host: "evil.example:4317" } });
  assert.equal(r.status, 403);
});

test("cross-origin requests are rejected", async () => {
  assert.equal((await request("GET", "/api/repo", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await request("GET", "/api/repo", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
});

test("local UI requests are allowed", async () => {
  assert.equal((await request("GET", "/api/repo", { headers: { origin: `http://localhost:${port}` } })).status, 200);
});

test("POST without JSON content type is rejected (CSRF via form/text)", async () => {
  const r = await request("POST", "/api/repo/open", { body: "input=/tmp", headers: { "content-type": "text/plain" } });
  assert.equal(r.status, 415);
});

test("security headers are set", async () => {
  const r = await request("GET", "/api/repo");
  assert.match(String(r.headers["content-security-policy"]), /default-src 'self'/);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["x-powered-by"], undefined);
});

test("refuses to open filesystem root, home and credential folders", async () => {
  assert.equal((await open("/")).status, 400);
  assert.equal((await open(os.homedir())).status, 400);
  assert.equal((await open("/etc")).status, 400);
});

test("refuses plain-http and local-protocol git URLs", async () => {
  assert.equal((await open("http://example.com/a/b.git")).status, 400);
  assert.equal((await open("ext::sh -c touch% /tmp/pwned")).status, 404); // treated as a (missing) folder, never passed to git
});

test("path traversal out of the repo is blocked", async () => {
  assert.equal((await open(fixture)).status, 200);
  assert.equal((await request("GET", "/api/file?path=hello.txt")).body.content, "hello\n");
  for (const p of ["../../../../etc/passwd", "/etc/passwd", "escape-link", "%2e%2e/%2e%2e/etc/passwd"]) {
    const r = await request("GET", `/api/file?path=${encodeURIComponent(p)}`);
    assert.ok(r.status === 403 || r.status === 404, `${p} → ${r.status}`);
    assert.equal(r.body?.content, undefined, `${p} leaked content`);
  }
});

test("invalid regex returns 400, not a server error", async () => {
  await open(fixture);
  assert.equal((await request("GET", "/api/tools/search?q=%28unclosed&regex=1")).status, 400);
});

test("oversized JSON body is rejected", async () => {
  const r = await request("POST", "/api/repo/open", { body: { input: "x".repeat(100_000) } });
  assert.equal(r.status, 413);
});

test("unknown routes get a JSON 404 that keeps the full CSP (vibe-check: base-uri, form-action)", async () => {
  for (const url of ["/", "/no-such-page", "/.env"]) {
    const r = await request("GET", url);
    assert.equal(r.status, 404, url);
    assert.deepEqual(r.body, { error: "Not found." });
    const csp = String(r.headers["content-security-policy"]);
    for (const d of ["base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'"]) assert.ok(csp.includes(d), `${url}: ${d} in ${csp}`);
  }
});
