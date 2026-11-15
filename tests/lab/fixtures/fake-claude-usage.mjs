#!/usr/bin/env node
// Fake claude with a cost/usage envelope. Records args to FAKE_CLAUDE_ARGS_FILE. Never calls a model.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const env = process.env;
if (env.FAKE_CLAUDE_ARGS_FILE) writeFileSync(env.FAKE_CLAUDE_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
for await (const chunk of process.stdin) void chunk;
const model = process.argv[process.argv.indexOf("--model") + 1] ?? "unknown";
const raw = readFileSync(fileURLToPath(new URL("../../fixtures/planner/extract-valid.json", import.meta.url)), "utf8");
process.stdout.write(JSON.stringify({
  type: "result", subtype: "success", is_error: false, session_id: "0", result: "", structured_output: JSON.parse(raw),
  total_cost_usd: 0.0123,
  usage: { model, input_tokens: 11, output_tokens: 22, cache_read_input_tokens: 33, cache_creation_input_tokens: 44 },
}) + "\n");
