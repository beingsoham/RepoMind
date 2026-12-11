// Secrets Scan and Vulnerable Dependencies.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { scanSecrets, findBinary } = await import("../server/tools/secrets.ts");
const { parseOsv, compareVersions, severityOf, scanVulns } = await import("../server/tools/vulns.ts");

// Fake but correctly shaped AWS key IDs (A-Z and 2-7 only; no "EXAMPLE", which gitleaks skips).
// Built at runtime so the full value never appears in RepoMind's own source, keeping our own
// secret scanners (gitleaks, Semgrep) clean without any allowlist.
const AWS = ["AKIA", "IOSFODNN7EXAMPL3"].join("");
const OLD_AWS = ["AKIA", "J2ZXQW7RT4KLYMQZ"].join("");
let dir = "";
const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-secrets-"));
  git("init", "-q");
  await fs.writeFile(path.join(dir, "old.js"), `const key = "${OLD_AWS}";\n`);
  git("add", "-A"); git("commit", "-qm", "oops");
  await fs.rm(path.join(dir, "old.js"));               // leak removed, but still in history
  await fs.writeFile(path.join(dir, "config.js"), `\nconst aws = "${AWS}";\n`);
  await fs.writeFile(path.join(dir, ".env"), "DB_PASSWORD=hunter2\n");
  await fs.writeFile(path.join(dir, ".env.example"), "DB_PASSWORD=\n");
  git("add", "-A"); git("commit", "-qm", "config");
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

const gitleaks = findBinary("gitleaks");

test("finds a key in current files, and never returns the secret value", { skip: !gitleaks && "gitleaks not installed" }, async () => {
  const r = await scanSecrets("files");
  const aws = r.findings.find((f) => f.file === "config.js");
  assert.ok(aws, "AWS key found");
  assert.equal(aws.line, 2);
  assert.equal(aws.confidence, "high");
  assert.ok(!JSON.stringify(r).includes(AWS), "secret value must not appear in the result");
});

test("history mode finds leaks that were deleted, marked as not in current files", { skip: !gitleaks && "gitleaks not installed" }, async () => {
  const r = await scanSecrets("history");
  const old = r.findings.find((f) => f.file === "old.js");
  assert.ok(old, "deleted leak found in history");
  assert.equal(old.inCurrentFiles, false);
  assert.match(old.commit ?? "", /^[0-9a-f]{40}$/);
  assert.equal(r.findings.find((f) => f.file === "config.js")?.inCurrentFiles, true);
  assert.ok(!JSON.stringify(r).includes(OLD_AWS));
});

test("committed .env files are flagged, examples are not", async () => {
  const r = await scanSecrets("files", { engine: "builtin" });
  assert.deepEqual(r.committedEnvFiles, [".env"]);
});

test("built-in fallback rules work without gitleaks and hide values too", async () => {
  const r = await scanSecrets("files", { engine: "builtin" });
  assert.equal(r.engine, "builtin");
  assert.ok(r.findings.some((f) => f.file === "config.js" && f.rule === "aws-access-key"));
  assert.ok(!JSON.stringify(r).includes(AWS));
});

test("parses osv-scanner output: CVE ids, severity, smallest full fix", async () => {
  const json = JSON.parse(await fs.readFile(new URL("./fixtures/osv-lodash-4.17.15.json", import.meta.url), "utf8"));
  const { packages, scanned } = parseOsv(json, "/ROOT");
  assert.equal(scanned, 1);
  const lodash = packages[0];
  assert.equal(lodash.name, "lodash");
  assert.equal(lodash.source, "package-lock.json");
  assert.ok(lodash.vulns.length >= 3);
  assert.ok(lodash.vulns.every((v) => /^CVE-/.test(v.id) || /^GHSA-/.test(v.id)));
  assert.equal(lodash.vulns[0].severity, "high", "sorted most severe first");
  assert.equal(lodash.fix, "4.18.0"); // the smallest version fixing ALL five advisories
});

test("version compare and severity bands", () => {
  assert.ok(compareVersions("1.10.0", "1.9.3") > 0);
  assert.ok(compareVersions("4.17.21", "4.17.15") > 0);
  assert.equal(severityOf(9.8), "critical");
  assert.equal(severityOf(5.3), "medium");
  assert.equal(severityOf(null, "MODERATE"), "medium");
});

test("offline mode without a database asks before downloading", { skip: !findBinary("osv-scanner") && "osv-scanner not installed" }, async () => {
  await fs.writeFile(path.join(dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/lodash": { version: "4.17.15" } } }));
  await openRepo(dir);
  process.env.OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY = await fs.mkdtemp(path.join(os.tmpdir(), "osv-empty-"));
  const r = await scanVulns("offline");
  assert.equal(r.needsDownload, true);
  assert.equal(r.packages.length, 0);
});
