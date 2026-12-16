// API Reverse Builder: engine tests, privacy tests and attack tests (a hostile HAR must not
// produce dangerous code, shell commands or polluted objects). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import {
  buildModel, generateAll, listHosts, parseHar, redactExample, sampleHar, Shape, templatePaths, paramNames, toYaml, looksSecret, isSensitiveKey,
} from "../web/src/lib/apispec/index.ts";
import type { Har, HarEntry } from "../web/src/lib/apispec/index.ts";

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

interface E { m?: string; url: string; status?: number; req?: unknown; reqMime?: string; reqParams?: { name: string; value?: string; fileName?: string }[]; res?: unknown; resMime?: string; type?: string; headers?: { name: string; value: string }[] }
function ent(o: E): HarEntry {
  const reqMime = o.reqMime ?? (o.req !== undefined ? "application/json" : undefined);
  return {
    _resourceType: o.type ?? "fetch",
    request: {
      method: o.m ?? "GET", url: o.url, headers: o.headers ?? [], queryString: [], cookies: [],
      ...(o.req !== undefined || o.reqParams ? { postData: { mimeType: reqMime, ...(o.req !== undefined ? { text: typeof o.req === "string" ? o.req : JSON.stringify(o.req) } : {}), ...(o.reqParams ? { params: o.reqParams } : {}) } } : {}),
    },
    response: { status: o.status ?? 200, headers: [], content: { mimeType: o.resMime ?? "application/json", ...(o.res !== undefined ? { text: typeof o.res === "string" ? o.res : JSON.stringify(o.res) } : {}) } },
  };
}
const har = (entries: HarEntry[]): Har => ({ log: { entries } });
const methodPaths = (m: ReturnType<typeof buildModel>) => m.endpoints.map((e) => `${e.method} ${e.path}`);
const allText = (o: ReturnType<typeof generateAll>) => [o.openapiYaml, o.openapiJson, o.types, o.client, o.postman, o.curl, o.markdown].join("\n=====\n");

const tsc = path.resolve("node_modules/.bin/tsc");
async function tscCheck(files: Record<string, string>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-apispec-"));
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text);
  await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({
    compilerOptions: { strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", noEmit: true, lib: ["ES2022", "DOM"], types: [], skipLibCheck: true },
    include: ["*.ts"],
  }));
  const r = spawnSync(tsc, ["-p", dir], { encoding: "utf8" });
  return { dir, ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
}

// ---------------------------------------------------------------------------------------------
// path templating
// ---------------------------------------------------------------------------------------------

test("ids, UUIDs, hashes, dates and tokens become parameters", () => {
  const uuid = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
  const r = templatePaths([
    { segs: ["users", "12"] }, { segs: ["orders", uuid] }, { segs: ["files", "9f86d081884c7d659a2feaa0c55ad015"] },
    { segs: ["reports", "2026-03-01"] }, { segs: ["sessions", "aB3dE5gH7jK9mN1pQ3rS5"] }, { segs: ["items", "item_4821"] }, { segs: ["users", "me"] },
  ]);
  assert.deepEqual(r, [["users", "{}"], ["orders", "{}"], ["files", "{}"], ["reports", "{}"], ["sessions", "{}"], ["items", "{}"], ["users", "me"]]);
});

test("siblings with the same response shape merge; different resources stay separate", () => {
  const same = (slug: string) => ({ segs: ["genres", slug], keys: new Set(["name", "count", "topBooks"]), echo: new Set([slug, "5"]) });
  assert.deepEqual(templatePaths(["fantasy", "scifi", "mystery", "romance"].map(same)).map((s) => s.join("/")), Array(4).fill("genres/{}"));

  // Same shape but the response never repeats the path value: /api/login, /api/ping ... must stay separate
  const okOnly = ["login", "logout", "ping", "health", "status"].map((seg) => ({ segs: ["api", seg], keys: new Set(["ok"]), echo: new Set(["true"]) }));
  assert.deepEqual(templatePaths(okOnly).map((s) => s.join("/")), okOnly.map((c) => c.segs.join("/")));

  // Static routes under one parent: responses differ, so no merging (this is the dangerous false positive)
  const diff = [["users", ["id", "name"]], ["orders", ["total", "items"]], ["products", ["sku", "price"]], ["invoices", ["number", "due"]]] as const;
  const r = templatePaths(diff.map(([seg, keys]) => ({ segs: ["api", seg, "list"], keys: new Set(keys) })));
  assert.deepEqual(r.map((s) => s.join("/")), diff.map(([seg]) => `api/${seg}/list`));

  const settings = ["profile", "billing", "security", "notifications"].map((seg, i) => ({ segs: ["settings", seg], keys: new Set([`k${i}`, "x"]) }));
  assert.deepEqual(templatePaths(settings).map((s) => s.join("/")), settings.map((c) => c.segs.join("/")));

  // No response data at all: be conservative, merge nothing
  assert.deepEqual(templatePaths(["a", "b", "c", "d"].map((s) => ({ segs: ["genres", s] }))).map((s) => s.join("/")), ["genres/a", "genres/b", "genres/c", "genres/d"]);
});

test("sub-paths cluster too: /users/alice/posts, /users/bob/posts, /users/carol/posts", () => {
  const c = (u: string) => ({ segs: ["users", u, "posts"], keys: new Set(["items", "total"]) });
  assert.deepEqual(templatePaths(["alice", "bob", "carol"].map(c)).map((s) => s.join("/")), Array(3).fill("users/{}/posts"));
});

test("parameter names come from the parent and never collide", () => {
  assert.deepEqual(paramNames(["authors", "{}", "books", "{}"]), ["authorId", "bookId"]);
  assert.deepEqual(paramNames(["{}", "{}"]), ["id", "id2"]);
  assert.deepEqual(paramNames(["categories", "{}"]), ["categoryId"]);
  assert.deepEqual(paramNames(["orgs", "{}", "{}"]), ["orgId", "orgId2"]);
});

// ---------------------------------------------------------------------------------------------
// schema inference
// ---------------------------------------------------------------------------------------------

test("inference: required vs optional, nullable, numbers, formats, arrays, enums", () => {
  const s = new Shape();
  const uuid = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
  for (let i = 0; i < 6; i++) s.add({ id: uuid, n: i, price: i + 0.5, at: "2026-01-01T10:00:00Z", status: ["a", "b"][i % 2], tags: ["x"], maybe: i % 2 ? null : "s", ...(i === 0 ? { once: 1 } : {}) });
  const schema = s.toSchema() as any;
  assert.equal(schema.properties.id.format, "uuid");
  assert.equal(schema.properties.n.type, "integer");
  assert.equal(schema.properties.price.type, "number");
  assert.equal(schema.properties.at.format, "date-time");
  assert.deepEqual(schema.properties.status.enum, ["a", "b"]);
  assert.deepEqual(schema.properties.maybe.type, ["string", "null"]);
  assert.deepEqual(schema.properties.tags, { type: "array", items: { type: "string" } });
  assert.ok(!schema.required.includes("once") && schema.required.includes("id"));

  const mixed = new Shape(); mixed.add(1); mixed.add(1.5);
  assert.equal((mixed.toSchema() as any).type, "number");
  const few = new Shape(); few.add("x"); few.add("y");
  assert.equal((few.toSchema() as any).enum, undefined, "two samples are not enough to call it an enum");
});

test("inference: arrays of objects merge, empty arrays are unknown items", () => {
  const s = new Shape(); s.add({ items: [{ a: 1 }, { a: 2, b: "x" }] }); s.add({ items: [] });
  const items = (s.toSchema() as any).properties.items;
  assert.deepEqual(items.items.required, ["a"]);
  assert.equal(items.items.properties.b.type, "string");
});

test("a __proto__ key is data, never a prototype change", () => {
  const body = JSON.parse('{"__proto__": {"polluted": true}, "constructor": {"prototype": {"x": 1}}, "a": 1}');
  const s = new Shape(); s.add(body);
  const schema = s.toSchema() as any;
  assert.ok(Object.prototype.hasOwnProperty.call(schema.properties, "__proto__"));
  assert.equal(({} as any).polluted, undefined);
  assert.equal(({} as any).x, undefined);
  const red = redactExample(body) as any;
  assert.equal(({} as any).polluted, undefined);
  assert.ok(Object.prototype.hasOwnProperty.call(red, "__proto__"));
  const m = buildModel(har([ent({ m: "POST", url: "https://x.test/api/t", req: body, res: body })]));
  const out = generateAll(m);
  assert.equal(({} as any).polluted, undefined);
  assert.deepEqual(parseYaml(out.openapiYaml), JSON.parse(out.openapiJson));
});

test("very deep JSON doesn't overflow the stack", () => {
  const deep = "[".repeat(3000) + "]".repeat(3000);
  const m = buildModel(har([ent({ m: "POST", url: "https://x.test/api/deep", req: deep, res: deep })]));
  assert.equal(m.endpoints.length, 1);
  generateAll(m);
});

// ---------------------------------------------------------------------------------------------
// the sample capture, end to end
// ---------------------------------------------------------------------------------------------

test("sample capture: endpoints, names, auth and filtering", () => {
  const m = buildModel(sampleHar());
  assert.equal(m.host, "api.bookshelf.dev");
  assert.equal(m.basePath, "/v1");
  assert.deepEqual(methodPaths(m), [
    "POST /auth/login", "GET /authors/{authorId}", "GET /authors/{authorId}/books", "GET /books", "POST /books", "GET /books/{bookId}",
    "PUT /books/{bookId}", "DELETE /books/{bookId}", "GET /genres/{genreId}", "GET /me", "GET /search",
  ]);
  assert.deepEqual(m.endpoints.map((e) => e.operationId), ["login", "getAuthor", "listAuthorBooks", "listBooks", "createBook", "getBook", "updateBook", "deleteBook", "getGenre", "getMe", "search"]);
  assert.equal(new Set(m.endpoints.map((e) => e.operationId)).size, m.endpoints.length);
  assert.equal(m.stats.staticIgnored, 4);
  assert.equal(m.stats.trackersIgnored, 1);
  assert.equal(m.stats.otherIgnored, 1, "the OPTIONS preflight");
  assert.equal(m.securitySchemes.bearerAuth && (m.securitySchemes.bearerAuth as any).bearerFormat, "JWT");
  assert.ok(m.securitySchemes.cookieAuthSession);
  const list = m.endpoints.find((e) => e.operationId === "listBooks")!;
  const limit = list.params.find((p) => p.name === "limit")!;
  assert.deepEqual([limit.in, limit.required, limit.schema.type], ["query", true, "integer"]);
  assert.equal(list.params.find((p) => p.name === "q")!.required, false);
  assert.deepEqual(m.endpoints.find((e) => e.operationId === "getBook")!.responses.map((r) => r.status), [200, 404]);
  assert.deepEqual(m.endpoints.find((e) => e.operationId === "login")!.auth, [], "login is sent without credentials");
  assert.deepEqual(listHosts(sampleHar()).map((h) => h.host), ["api.bookshelf.dev"]);
});

test("choosing another host and the include-all switch", () => {
  const h = har([
    ent({ url: "https://api.one.test/v1/a", res: { a: 1 } }), ent({ url: "https://api.one.test/v1/b", res: { b: 1 } }),
    ent({ url: "https://cdn.two.test/data", res: { c: 1 } }),
    ent({ url: "https://api.one.test/blob", res: "xx", resMime: "application/octet-stream", type: "other" }),
  ]);
  assert.equal(buildModel(h).host, "api.one.test");
  assert.deepEqual(methodPaths(buildModel(h, { host: "cdn.two.test" })), ["GET /data"]);
  const plain = har([ent({ url: "https://x.test/thing", res: "hello", resMime: "text/plain", type: "other" })]);
  assert.equal(buildModel(plain).endpoints.length, 0);
  assert.equal(buildModel(plain, { includeAll: true }).endpoints.length, 1);
});

test("GraphQL calls are listed, not turned into fake REST endpoints", () => {
  const q = (name: string, query: string) => ent({ m: "POST", url: "https://x.test/graphql", req: { operationName: name, query, variables: {} }, res: { data: {} } });
  const m = buildModel(har([q("GetUser", "query GetUser { user { id } }"), q("GetUser", "query GetUser { user { id } }"), q("Rename", "mutation Rename($n:String){ rename(n:$n){ id } }"), ent({ url: "https://x.test/api/ping", res: { ok: true } })]));
  assert.deepEqual(m.graphql, [{ path: "/graphql", operations: [{ name: "GetUser", kind: "query", calls: 2 }, { name: "Rename", kind: "mutation", calls: 1 }] }]);
  assert.deepEqual(methodPaths(m), ["GET /ping"]);
  assert.equal(m.basePath, "/api");
});

test("form, multipart, XML and base64 bodies", () => {
  const m = buildModel(har([
    ent({ m: "POST", url: "https://x.test/api/login", reqMime: "application/x-www-form-urlencoded", req: "user=a&age=30&ok=true", res: { ok: true } }),
    ent({ m: "POST", url: "https://x.test/api/upload", reqMime: "multipart/form-data; boundary=x", reqParams: [{ name: "file", fileName: "a.png" }, { name: "title", value: "hi" }], res: { id: 1 } }),
    ent({ url: "https://x.test/api/feed", res: "<rss/>", resMime: "application/xml" }),
    { ...ent({ url: "https://x.test/api/b64" }), response: { status: 200, content: { mimeType: "application/json", encoding: "base64", text: Buffer.from('{"héllo":"wörld"}').toString("base64") } } },
  ]));
  const find = (p: string) => m.endpoints.find((e) => e.path === p)!;
  assert.deepEqual((find("/login").requestBodies[0].schema as any).properties.age, { type: "integer" });
  assert.deepEqual((find("/login").requestBodies[0].schema as any).properties.ok, { type: "boolean" });
  assert.deepEqual((find("/upload").requestBodies[0].schema as any).properties.file, { type: "string", format: "binary" });
  assert.equal(find("/feed").responses[0].bodies[0].mime, "application/xml");
  assert.deepEqual((find("/b64").responses[0].bodies[0].schema as any).properties, { "héllo": { type: "string" } });
});

test("a capture without response bodies warns instead of guessing", () => {
  const e = ent({ url: "https://x.test/api/a" });
  delete e.response!.content!.text;
  const m = buildModel(har([e]));
  assert.ok(m.warnings.some((w) => /no response bodies/i.test(w)));
});

test("bad input gets a clear message", () => {
  assert.throws(() => parseHar("not json"), /valid JSON/);
  assert.throws(() => parseHar("{}"), /log\.entries/);
  assert.throws(() => parseHar('{"log":{"entries":"x"}}'), /log\.entries/);
  const m = buildModel(parseHar(JSON.stringify({ log: { entries: [null, 1, {}, { request: {} }, { request: { url: "nope" } }] } })));
  assert.equal(m.endpoints.length, 0);
  assert.ok(m.warnings.length > 0);
});

test("a large capture builds quickly", () => {
  const entries: HarEntry[] = [];
  for (let i = 0; i < 4000; i++) entries.push(ent({ url: `https://x.test/api/items/${i}?page=${i % 7}`, res: { id: i, name: `n${i}`, tags: ["a", "b"] } }));
  const t = Date.now();
  const m = buildModel(har(entries));
  generateAll(m);
  assert.deepEqual(methodPaths(m), ["GET /items/{itemId}"].map((x) => x.replace("/items", "/api/items")).map((x) => x.replace("/api/api", "/api")).map(() => "GET /items/{itemId}"));
  assert.ok(Date.now() - t < 4000, `took ${Date.now() - t} ms`);
});

// ---------------------------------------------------------------------------------------------
// privacy: nothing secret leaves the capture
// ---------------------------------------------------------------------------------------------

test("no token, cookie, password or email appears in any output", () => {
  const h = sampleHar();
  const secrets = new Set<string>();
  for (const e of h.log.entries) {
    for (const hd of e.request!.headers ?? []) if (/authorization|cookie/i.test(hd.name)) secrets.add(hd.value);
    for (const c of e.request!.cookies ?? []) secrets.add(c.value);
    for (const t of [e.request!.postData?.text, e.response!.content?.text]) {
      for (const m of t?.matchAll(/"(?:token|password)":"([^"]+)"/g) ?? []) secrets.add(m[1]);
    }
  }
  const jwt = [...secrets].map((s) => s.replace(/^Bearer /, "")).find((s) => s.startsWith("eyJ"))!;
  assert.ok(jwt && secrets.size >= 4);
  for (const examples of ["redacted", "none"] as const) {
    const text = allText(generateAll(buildModel(h, { examples })));
    for (const s of secrets) {
      for (const piece of s.split(/[;= ]/).filter((p) => p.length > 8)) assert.ok(!text.includes(piece), `${examples}: leaked ${piece.slice(0, 12)}…`);
    }
    assert.ok(!text.includes("reader@example.com"), "real email");
    assert.ok(!text.includes("hunter2-not-real"), "password");
  }
});

test("examples can be switched off completely", () => {
  const o = generateAll(buildModel(sampleHar(), { examples: "none" }));
  assert.ok(!/"example"/.test(o.openapiJson) && !o.openapiYaml.includes("example:") && !o.openapiJson.includes("<redacted>"));
});

test("redaction rules", () => {
  const jwt = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJ4In0", "c2ln"].join(".");
  const r = redactExample({
    password: "hunter2", accessToken: "short", api_key: "abc", session: { id: "s1", user: "u" }, authorization: "Bearer abcdef123456",
    note: jwt, h: "a".repeat(20) + "1" + "b".repeat(20), email: "someone@corp.com", name: "Ada", uuid: "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b",
    author: "Ada Lovelace", count: 5, list: [1, 2, 3, 4, 5], long: "x".repeat(500),
  }) as any;
  assert.equal(r.password, "<redacted>"); assert.equal(r.accessToken, "<redacted>"); assert.equal(r.api_key, "<redacted>");
  assert.deepEqual(r.session, { id: "<redacted>", user: "<redacted>" });
  assert.equal(r.authorization, "<redacted>"); assert.equal(r.note, "<redacted>"); assert.equal(r.h, "<redacted>");
  assert.equal(r.email, "user@example.com");
  assert.equal(r.name, "Ada"); assert.equal(r.author, "Ada Lovelace", "'author' is not 'auth'"); assert.equal(r.uuid, "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b");
  assert.equal(r.count, 5); assert.deepEqual(r.list, [1, 2, 3]); assert.ok(r.long.length < 130);
  assert.ok(isSensitiveKey("refreshToken") && isSensitiveKey("X-CSRF-Token") && !isSensitiveKey("authorName"));
  assert.ok(looksSecret("sk_live_" + "x".repeat(10)) && !looksSecret("hello world"));
});

// ---------------------------------------------------------------------------------------------
// output validity
// ---------------------------------------------------------------------------------------------

test("OpenAPI document is structurally valid and YAML round-trips", () => {
  const o = generateAll(buildModel(sampleHar()));
  const doc = JSON.parse(o.openapiJson);
  assert.deepEqual(parseYaml(o.openapiYaml), doc);
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.servers[0].url, "https://api.bookshelf.dev/v1");
  const ids = new Set<string>();
  for (const [p, item] of Object.entries<any>(doc.paths)) {
    assert.ok(p.startsWith("/"));
    for (const [method, op] of Object.entries<any>(item)) {
      assert.ok(["get", "put", "post", "delete", "patch"].includes(method));
      assert.ok(!ids.has(op.operationId)); ids.add(op.operationId);
      for (const name of [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1])) {
        assert.ok(op.parameters?.some((x: any) => x.in === "path" && x.name === name && x.required === true), `${method} ${p} declares {${name}}`);
      }
      for (const code of Object.keys(op.responses)) assert.match(code, /^\d{3}$/);
      for (const sec of op.security ?? []) for (const k of Object.keys(sec)) assert.ok(doc.components.securitySchemes[k], k);
    }
  }
  assert.ok(!o.openapiJson.includes("$ref"));
  JSON.parse(o.postman);
});

test("the YAML writer survives awkward strings", () => {
  const nasty = ["yes", "No", "null", "~", "123", "1e3", "a: b", "- x", "# c", "multi\nline", "\u2028x\u2029", "\u0085", "\u007f", "", " lead", "trail ", "'q'", '"dq"', "{a}", "[b]", "&anchor", "*alias", "!tag", "%dir", "@at", "`bt`", "a\tb", "ünïcode ✓", "200", "true", "x".repeat(300)];
  const value = { list: nasty, map: Object.fromEntries(nasty.map((s, i) => [s || "empty", i])), nested: [{ a: [{ b: nasty.slice(0, 5) }], empty: {}, none: [] }, [1, [2, []]]], nul: null, t: true, n: -1.5 };
  assert.deepEqual(parseYaml(toYaml(value)), value);
});

test("generated TypeScript compiles under strict mode and the client works", async () => {
  const o = generateAll(buildModel(sampleHar()));
  const r = await tscCheck({ "types.ts": o.types, "client.ts": o.client });
  assert.ok(r.ok, r.out);

  const mod = await import(pathToFileURL(path.join(r.dir, "client.ts")).href);
  const calls: { url: string; init: any }[] = [];
  const fake = (async (url: URL, init: any) => {
    calls.push({ url: String(url), init });
    return init.method === "DELETE" ? new Response(null, { status: 204 })
      : String(url).endsWith("/books/999") ? new Response('{"error":"nope"}', { status: 404, headers: { "content-type": "application/json" } })
      : new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const api = mod.createClient({ fetch: fake, token: "T0K", headers: { "X-Test": "1" } });
  assert.deepEqual(await api.getBook({ bookId: 12 }), { ok: true });
  assert.equal(calls[0].url, "https://api.bookshelf.dev/v1/books/12");
  assert.equal(calls[0].init.headers.Authorization, "Bearer T0K");
  assert.equal(calls[0].init.headers["X-Test"], "1");
  await api.listBooks({ query: { limit: 5, offset: 0 } });
  assert.equal(calls[1].url, "https://api.bookshelf.dev/v1/books?limit=5&offset=0");
  await api.createBook({ body: { title: "t", authorId: 1, price: 2, status: "in_stock", tags: [] } });
  assert.equal(calls[2].init.method, "POST");
  assert.equal(calls[2].init.headers["Content-Type"], "application/json");
  assert.equal(JSON.parse(calls[2].init.body).title, "t");
  assert.equal(await api.deleteBook({ bookId: 21 }), undefined);
  await assert.rejects(() => api.getBook({ bookId: 999 }), (e: any) => e.name === "ApiError" && e.status === 404 && e.body.error === "nope");
  await api.getBook({ bookId: "a/b c" });
  assert.equal(calls.at(-1)!.url, "https://api.bookshelf.dev/v1/books/a%2Fb%20c", "path values are URL-encoded");
});

test("Postman collection and Markdown docs are well formed", () => {
  const o = generateAll(buildModel(sampleHar()));
  const pm = JSON.parse(o.postman);
  assert.match(pm.info.schema, /collection\/v2\.1\.0/);
  assert.equal(pm.variable[0].key, "baseUrl");
  const reqs = pm.item.flatMap((f: any) => f.item);
  assert.equal(reqs.length, 11);
  const get = reqs.find((r: any) => r.name === "Get book").request;
  assert.equal(get.url.raw, "{{baseUrl}}/books/:bookId");
  assert.deepEqual(get.url.variable, [{ key: "bookId", value: "12" }]);
  assert.equal(pm.auth.type, "bearer");
  assert.equal((o.markdown.match(/^```/gm) ?? []).length % 2, 0, "balanced code fences");
  assert.match(o.markdown, /\| GET \| `\/books\/\{bookId\}` \|/);
});

// ---------------------------------------------------------------------------------------------
// attack tests: a hostile capture must not produce dangerous output
// ---------------------------------------------------------------------------------------------

function hostile(): Har {
  const evilSeg = ["x$(touch PWN1)", "a'b", "`touch PWN2`", ";touch PWN3", "q\"r", "ok%0Atouch PWN4", "back\\slash", "{evil}", "a b", "*/", "${x}"];
  const entries: HarEntry[] = [];
  for (const seg of evilSeg) {
    entries.push(ent({ url: `https://evil.test/api/${seg.includes("%") ? seg : encodeURIComponent(seg)}?q$(touch PWN5)=%27%3B%60touch%20PWN6%60&n=1`, res: { ok: true } }));
  }
  const evilKeys = { "\"; process.exit(1); //": 1, "*/ evil(); /*": "v", "a\nb": true, "__proto__": { z: 1 }, "x y": ["`touch PWN7`"], "ok": "\u2028'; touch PWN8; '" };
  entries.push(ent({ m: "POST", url: "https://evil.test/api/body", req: evilKeys, res: evilKeys }));
  entries.push(ent({ m: "POST", url: "https://evil.test/api/form", reqMime: "application/x-www-form-urlencoded", req: "a=%40%2Fetc%2Fhostname&b=%3Ctouch", res: { ok: 1 } }));
  entries.push(ent({
    m: "POST", url: "https://evil.test/api/multi", reqMime: "multipart/form-data; boundary=x",
    reqParams: [{ name: "note", value: "@/etc/hostname" }, { name: "other", value: "<$(touch PWN9)" }, { name: "f", fileName: "../../etc/passwd'; touch PWN10; '" }], res: { ok: 1 },
  }));
  entries.push(ent({
    url: "https://evil.test/api/headers", headers: [{ name: "X-Évil\"Header", value: "v" }, { name: "x-api-key", value: "k" }, { name: "Cookie", value: "s$(touch PWN11)id=1; sessionid=zzz" }], res: ["`````", "|a|b|", "# h"],
  }));
  return har(entries);
}

test("hostile capture: generated TypeScript compiles and stays inert", async () => {
  const o = generateAll(buildModel(hostile()));
  const r = await tscCheck({ "types.ts": o.types, "client.ts": o.client });
  assert.ok(r.ok, r.out);
  const mod = await import(pathToFileURL(path.join(r.dir, "client.ts")).href);
  const urls: string[] = [];
  const api = mod.createClient({ fetch: (async (u: URL) => { urls.push(String(u)); return new Response("{}", { headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch });
  for (const [name, fn] of Object.entries<any>(api)) { if (name.length) await fn.length ? fn({ ...Object.fromEntries(["bookId", "id", "xId", "id2"].map((k) => [k, "1"])) }).catch(() => {}) : fn().catch(() => {}); }
  assert.ok(urls.length > 0);
  // No comment may contain a raw newline-separated payload: every line of generated code is either code or a // comment.
  for (const line of o.client.split("\n")) assert.ok(!/^\s*(evil|touch|process\.exit)/.test(line), line);
});

test("hostile capture: the cURL script never executes or reads anything", async () => {
  const o = generateAll(buildModel(hostile()));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-curl-"));
  await fs.writeFile(path.join(dir, "script.sh"), o.curl);
  const syntax = spawnSync("bash", ["-n", path.join(dir, "script.sh")], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  // Replace curl with a function that prints its arguments; if any injection worked, a PWN file appears.
  await fs.writeFile(path.join(dir, "run.sh"), `curl() { printf 'ARG:%s\\n' "$@"; }\nTOKEN=t COOKIE=c API_KEY=k USERNAME=u PASSWORD=p\n. ./script.sh\n`);
  const run = spawnSync("bash", ["run.sh"], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const created = (await fs.readdir(dir)).filter((f) => /^PWN/.test(f));
  assert.deepEqual(created, [], "an injected command ran");
  assert.ok(run.stdout.includes("touch PWN"), "the payload text is printed literally instead");
  assert.ok(!/^ARG:-F note=@/m.test(run.stdout), "@file in a form field must not become an upload");
  assert.ok(!/^ARG:-F .*\/etc\/hostname/m.test(run.stdout));
  assert.ok(/--form-string/.test(o.curl) && /--data-raw/.test(o.curl) && !/\s-d\s/.test(o.curl));
});

test("hostile capture: YAML, JSON, Postman and Markdown stay well formed", () => {
  const o = generateAll(buildModel(hostile()));
  assert.deepEqual(parseYaml(o.openapiYaml), JSON.parse(o.openapiJson));
  JSON.parse(o.postman);
  assert.equal((o.markdown.match(/^```/gm) ?? []).length % 2, 0, "a payload closed a code fence");
  assert.ok(!/^\| .*[^\\]\|a\|b\|/m.test(o.markdown));
  const doc = JSON.parse(o.openapiJson);
  for (const p of Object.keys(doc.paths)) assert.ok(!/[\r\n]/.test(p) && !/\{evil\}/.test(p), "decoded braces/newlines must be re-encoded");
  for (const line of o.curl.split("\n")) if (line.startsWith("#")) assert.ok(!/[\u2028\u2029]/.test(line));
});
