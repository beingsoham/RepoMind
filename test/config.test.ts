// Config: the generic PORT variable must not move the local API (dev tools set it for Vite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const portWith = (env: Record<string, string>) =>
  execFileSync(process.execPath, ["--import", "tsx", "-e", `import("./server/config.ts").then((m) => process.stdout.write(String(m.CONFIG.port)))`],
    { env: { ...process.env, REPOMIND_PORT: "", REPOMIND_MODE: "", ...env } }).toString();

test("local mode ignores PORT and stays on 4317", () => {
  assert.equal(portWith({ PORT: "5173" }), "4317");
});

test("REPOMIND_PORT always wins", () => {
  assert.equal(portWith({ PORT: "5173", REPOMIND_PORT: "4500" }), "4500");
});

test("hosted mode honours PORT (hosting platforms set it)", () => {
  assert.equal(portWith({ PORT: "8080", REPOMIND_MODE: "hosted" }), "8080");
});
