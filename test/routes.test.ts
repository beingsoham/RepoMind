// API Routes across frameworks, including routers mounted from other files.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { apiRoutes } = await import("../server/tools/routes.ts");

let dir = "";
const files: Record<string, string> = {
  // Express with a router mounted from another file, a local router, route chaining and wrappers
  "server/app.ts": `import express from "express";
import users from "./users";
const app = express();
const admin = express.Router();
app.use("/api", users);
app.use("/admin", admin);
admin.delete("/cache", clearCache);
app.get("/health", asyncHandler(async (req, res) => res.send("ok")));
app.route("/items").get(listItems).post(createItem);
// app.get("/commented-out", x);
const params = new URLSearchParams(); params.get("q");`,
  "server/users.ts": `import { Router } from "express";
const router = Router();
router.get("/users/:id", auth, getUser);
router.post("/users", createUser);
export default router;`,
  "server/fast.ts": `fastify.route({ method: ["GET", "HEAD"], url: "/fast", handler: fastHandler });`,
  // NestJS
  "src/cats.controller.ts": `@Controller("cats")
export class CatsController {
  @Get(":id")
  @UseGuards(AuthGuard)
  async findOne() {}
  @Post()
  create() {}
}`,
  // Next.js app router + pages API, SvelteKit
  "app/api/posts/[id]/route.ts": `export async function GET() {}\nexport async function DELETE() {}`,
  "app/(marketing)/api/hello/route.ts": `export const POST = async () => {};`,
  "pages/api/login.ts": `export default function handler(req, res) { if (req.method === "POST") {} }`,
  "src/routes/todos/[id]/+server.ts": `export async function PATCH() {}`,
  // FastAPI with APIRouter prefix + include_router, Flask blueprint, Django
  "api/main.py": `from fastapi import FastAPI\nfrom .routers import items\napp = FastAPI()\napp.include_router(items.router, prefix="/v1")\n\n@app.get("/")\nasync def root():\n    return {}`,
  "api/routers/items.py": `from fastapi import APIRouter\nrouter = APIRouter(prefix="/items")\n\n@router.get("/{item_id}")\nasync def read_item(item_id: int):\n    pass\n\n@router.post("")\ndef create_item():\n    pass`,
  "api/__init__.py": ``,
  "api/routers/__init__.py": ``,
  "web/views.py": `bp = Blueprint("shop", __name__, url_prefix="/shop")\n\n@bp.route("/cart", methods=["GET", "POST"])\ndef cart():\n    pass`,
  "site/urls.py": `urlpatterns = [\n    path("about/", views.about),\n    path("blog/", include("blog.urls")),\n]`,
  // Go: Gin group + net/http 1.22 patterns
  "go/main.go": `package main
func main() {
  r := gin.Default()
  v1 := r.Group("/v1")
  v1.GET("/ping", ping)
  http.HandleFunc("GET /books/{id}", getBook)
  mux.Handle("/static/", fs)
}`,
  // Rust: Axum + Actix attribute
  "rs/src/main.rs": `let app = Router::new().route("/orders", get(list_orders).post(create_order));
#[get("/status")]
async fn status() -> impl Responder { "ok" }`,
  // Hand-written routing: Cloudflare Worker in Rust and in JS
  "worker/src/lib.rs": `match (req.method(), url.path()) {
    (Method::Post, "/v2/lyrics") => lyrics(&mut req).await,
    _ => not_found(),
}
if url.path() == "/stats" {}
let Some(id) = url.path().strip_prefix("/jam/") else { return };
match url.path() {
    "/report" => report(),
    _ => {}
}`,
  "web/Nav.tsx": `const active = location.pathname === \`/\${id}\` || location.pathname === "/settings";`,
  "worker/index.js": `const { pathname } = new URL(req.url);
if (pathname === "/ping") {}
switch (pathname) {
  case "/feed": break;
}`,
  // Tests must be ignored
  "server/app.test.ts": `app.get("/only-in-tests", h);`,
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-routes-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

const has = (routes: any[], method: string, p: string, extra: Record<string, unknown> = {}) =>
  routes.some((r) => r.method === method && r.path === p && Object.entries(extra).every(([k, v]) => r[k] === v));

test("Express: mounted routers, local routers, chaining, wrappers", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "GET", "/api/users/:id", { handler: "getUser", file: "server/users.ts" }));
  assert.ok(has(routes, "POST", "/api/users"));
  assert.ok(has(routes, "DELETE", "/admin/cache"));
  assert.ok(has(routes, "GET", "/health", { handler: "(inline)" }));
  assert.ok(has(routes, "GET", "/items", { handler: "listItems" }) && has(routes, "POST", "/items"));
  assert.ok(!routes.some((r) => r.path === "/commented-out" || r.path === "q" || r.path === "/only-in-tests"));
});

test("Fastify and NestJS", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "GET", "/fast") && has(routes, "HEAD", "/fast"));
  assert.ok(has(routes, "GET", "/cats/:id", { handler: "findOne", framework: "nestjs" }));
  assert.ok(has(routes, "POST", "/cats", { handler: "create" }));
});

test("file-based routes: Next.js app/pages and SvelteKit", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "GET", "/api/posts/:id") && has(routes, "DELETE", "/api/posts/:id"));
  assert.ok(has(routes, "POST", "/api/hello"), "route groups like (marketing) are dropped");
  assert.ok(has(routes, "POST", "/api/login", { framework: "next-pages" }));
  assert.ok(has(routes, "PATCH", "/todos/:id", { framework: "sveltekit" }));
});

test("Python: FastAPI prefixes through include_router, Flask blueprints, Django", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "GET", "/v1/items/{item_id}", { handler: "read_item" }));
  assert.ok(has(routes, "POST", "/v1/items"));
  assert.ok(has(routes, "GET", "/"));
  assert.ok(has(routes, "GET", "/shop/cart") && has(routes, "POST", "/shop/cart"));
  assert.ok(has(routes, "ANY", "/about", { framework: "django" }));
  assert.ok(!routes.some((r) => r.path.startsWith("/blog")), "include() is a prefix, not a route");
});

test("Go and Rust", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "GET", "/v1/ping", { handler: "ping" }));
  assert.ok(has(routes, "GET", "/books/{id}", { framework: "net/http" }));
  assert.ok(has(routes, "ANY", "/static"));
  assert.ok(has(routes, "GET", "/orders", { handler: "list_orders", framework: "axum" }) && has(routes, "POST", "/orders"));
  assert.ok(has(routes, "GET", "/status", { handler: "status" }));
});

test("hand-written routing in Rust and JS workers", async () => {
  const { routes } = await apiRoutes();
  assert.ok(has(routes, "POST", "/v2/lyrics", { handler: "lyrics", framework: "manual" }));
  for (const p of ["/stats", "/jam/*", "/report", "/ping", "/feed"]) assert.ok(has(routes, "ANY", p), p);
  assert.ok(!routes.some((r) => r.file === "web/Nav.tsx"), "client-side pathname checks are not HTTP routes");
});
