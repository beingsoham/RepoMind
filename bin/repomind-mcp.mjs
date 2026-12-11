#!/usr/bin/env node
// Launcher for the RepoMind MCP server. Usage: repomind-mcp [--repo <path>]  (defaults to the current folder)
import { register } from "tsx/esm/api";
register();
await import("../server/mcp.ts");
