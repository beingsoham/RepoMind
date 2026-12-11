// Setup info and a live self-test for RepoMind's MCP server, used by the "MCP Server" page.
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { getRepo } from "../repo.ts";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../bin/repomind-mcp.mjs");

export function mcpConfig() {
  const repo = getRepo();
  // Absolute node path: GUI apps (Cursor, Claude Desktop) often don't inherit your shell's PATH.
  return { node: process.execPath, script: SCRIPT, repo: repo.root, repoName: repo.name };
}

/** Launch the real MCP server against the open repo, list its tools and run one query. */
export async function mcpSelfTest() {
  const { node, script, repo } = mcpConfig();
  const started = Date.now();
  const client = new Client({ name: "repomind-selftest", version: "1.0.0" });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-mcp-selftest-"));
  try {
    await client.connect(new StdioClientTransport({
      command: node,
      args: [script, "--repo", repo],
      env: { ...(process.env as Record<string, string>), REPOMIND_DATA_DIR: dataDir },
      stderr: "ignore",
    }));
    const { tools } = await client.listTools();
    const r: any = await client.callTool({ name: "repo_overview", arguments: {} });
    const overview = JSON.parse(r.content?.[0]?.text ?? "{}");
    return {
      ok: !r.isError,
      ms: Date.now() - started,
      tools: tools.map((t) => ({ name: t.name, title: t.title ?? t.name, description: t.description ?? "" })),
      sample: { files: overview.files, languages: (overview.languages ?? []).slice(0, 3).map((l: any) => l.language), technologies: (overview.technologies ?? []).slice(0, 6).map((t: any) => t.name) },
    };
  } finally {
    await client.close().catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}
