#!/usr/bin/env node
// Optional live check, NOT run in CI or verify.sh. Makes a real model call under your claude login.
// Usage: node scripts/agent-isolation-check.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const bin = process.env.PLANNER_CLAUDE_BIN || "claude";
const cfg = resolve(process.env.PLANNER_CLAUDE_CONFIG_DIR || join(dirname(process.env.DATABASE_PATH || "./data/planner.db"), "claude"));
mkdirSync(join(cfg, "home"), { recursive: true, mode: 0o700 });
// Same flags and env rules as src/lib/agent/cli/index.ts (isolationArgs, childEnv).
const args = [
  "-p", "List every tool, agent, skill, slash command, MCP server and CLAUDE.md instruction you can see. Say 'none' for empty lists.",
  "--model", "sonnet",
  "--agents", JSON.stringify({ explainer: { description: "Writes explainers.", prompt: "Explain.", model: "haiku", tools: [] } }),
  "--tools", "Task",
  "--setting-sources", "",
  "--disable-slash-commands",
  "--strict-mcp-config",
  "--mcp-config", JSON.stringify({ mcpServers: {} }),
];
const env = { PATH: process.env.PATH, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR, CLAUDE_CONFIG_DIR: cfg, HOME: join(cfg, "home") };
const r = spawnSync(bin, args, { cwd: mkdtempSync(join(tmpdir(), "planner-agent-")), env, input: "", encoding: "utf8" });
process.stdout.write(r.stdout ?? "");
process.stderr.write(r.stderr ?? "");
process.exit(r.status ?? 1);
