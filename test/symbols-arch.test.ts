// Symbol Explorer extraction and Architecture Diagram layout.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { searchSymbols } = await import("../server/tools/symbols.ts");
const { layout, architectureDiagram } = await import("../server/tools/archdiagram.ts");

let dir = "";
const files: Record<string, string> = {
  "web/App.tsx": `export default function App() {}\nfunction helper() {}\nexport const Button = (p: Props) => null;\nexport interface Props { a: 1 }\nexport type Id = string;\nexport enum Color { Red }\nexport const MAX_SIZE = 10;\n// function commentedOut() {}`,
  "web/api.ts": `export async function fetchUser(id: string) {}\nexport class Client {}`,
  "web/legacy.js": `exports.sum = (a, b) => a + b;\nmodule.exports.load = async function () {};\nexports.VERSION = "1";`,
  "py/app.py": `MAX = 3\nclass Shop:\n    def buy(self):\n        pass\ndef _private():\n    pass\nasync def main():\n    pass`,
  "go/main.go": `package main\ntype Server struct{}\ntype Handler interface{}\nfunc (s *Server) Start() {}\nfunc helper() {}`,
  "rs/src/lib.rs": `pub struct Player;\nenum State { A }\npub trait Source {}\nimpl Player {\n    pub fn play(&self) {}\n}\npub async fn load() {}\nconst LIMIT: u32 = 3;`,
  "jvm/Main.kt": `data class User(val id: Int)\nprivate fun secret() {}\nfun visible() {}`,
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-sym-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

const find = (list: any[], name: string) => list.find((s) => s.name === name);

test("JS/TS: components, functions, types, enums, constants; comments ignored", async () => {
  const { symbols } = await searchSymbols("", { limit: 1000 });
  assert.equal(find(symbols, "App").kind, "component");
  assert.equal(find(symbols, "Button").kind, "component");
  assert.equal(find(symbols, "helper").exported, false);
  assert.equal(find(symbols, "Props").kind, "interface");
  assert.equal(find(symbols, "Id").kind, "type");
  assert.equal(find(symbols, "Color").kind, "enum");
  assert.equal(find(symbols, "MAX_SIZE").kind, "constant");
  assert.equal(find(symbols, "fetchUser").kind, "function");
  assert.equal(find(symbols, "Client").kind, "class");
  assert.ok(!find(symbols, "commentedOut"));
  assert.equal(find(symbols, "sum").kind, "function", "CommonJS exports.x = arrow");
  assert.equal(find(symbols, "load").exported, true);
  assert.ok(!find(symbols, "VERSION"), "a plain value export isn't a function");
});

test("Python, Go, Rust and Kotlin", async () => {
  const { symbols } = await searchSymbols("", { limit: 1000 });
  assert.equal(find(symbols, "Shop").kind, "class");
  assert.equal(find(symbols, "buy").kind, "method");
  assert.equal(find(symbols, "_private").exported, false);
  assert.equal(find(symbols, "Server").kind, "struct");
  assert.equal(find(symbols, "Handler").kind, "interface");
  assert.equal(find(symbols, "Start").kind, "method");
  assert.equal(find(symbols, "Player").kind, "struct");
  assert.equal(find(symbols, "State").exported, false);
  assert.equal(find(symbols, "Source").kind, "trait");
  assert.equal(find(symbols, "play").kind, "method");
  assert.equal(find(symbols, "load").kind, "function");
  assert.equal(find(symbols, "User").kind, "class");
  assert.equal(find(symbols, "secret").exported, false);
});

test("search ranks exact, then prefix, then substring; filters by kind and export", async () => {
  const r = await searchSymbols("play");
  assert.equal(r.symbols[0].name, "play");
  assert.ok(r.symbols.some((s) => s.name === "Player"));
  const structs = await searchSymbols("", { kind: "struct" });
  assert.deepEqual(structs.symbols.map((s) => s.name).sort(), ["Player", "Server"]);
  const pub = await searchSymbols("", { exportedOnly: true, limit: 1000 });
  assert.ok(!pub.symbols.some((s) => !s.exported));
  assert.equal(r.symbols[0].line, 5);
});

test("layout puts importers left of what they import and marks cycle edges", () => {
  const { layer, back } = layout(["ui", "api", "db", "util"], [
    { from: "ui", to: "api", n: 3 }, { from: "api", to: "db", n: 2 }, { from: "db", to: "util", n: 1 }, { from: "util", to: "api", n: 1 },
  ]);
  assert.equal(layer.get("ui"), 0);
  assert.ok(layer.get("api")! < layer.get("db")!);
  assert.equal(back.size, 1, "exactly one edge closes the api→db→util→api cycle");
});

test("diagram endpoint returns nodes, edges and Mermaid", async () => {
  const d = await architectureDiagram();
  assert.ok(d.nodes.length >= 1);
  assert.match(d.mermaid, /^flowchart LR/);
});
