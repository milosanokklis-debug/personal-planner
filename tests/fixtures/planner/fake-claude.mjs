#!/usr/bin/env node
// Fake `claude -p --output-format json`. Never calls a model.
// Env: FAKE_CLAUDE_FIXTURE (file in this dir, or absolute path, default valid-plan.json), FAKE_CLAUDE_MODE
// (exit-nonzero | hang | is-error), FAKE_CLAUDE_ENVELOPE (result | structured), FAKE_CLAUDE_ARGS_FILE,
// FAKE_CLAUDE_STDIN_FILE, FAKE_CLAUDE_PID_FILE.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const env = process.env;
if (env.FAKE_CLAUDE_ARGS_FILE) writeFileSync(env.FAKE_CLAUDE_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
if (env.FAKE_CLAUDE_PID_FILE) writeFileSync(env.FAKE_CLAUDE_PID_FILE, String(process.pid));

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) stdin += chunk;
if (env.FAKE_CLAUDE_STDIN_FILE) writeFileSync(env.FAKE_CLAUDE_STDIN_FILE, stdin);

if (env.FAKE_CLAUDE_MODE === "exit-nonzero") {
  process.stderr.write("fake claude: boom\n");
  process.exit(3);
}
if (env.FAKE_CLAUDE_MODE === "hang") {
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

if (env.FAKE_CLAUDE_MODE === "is-error") {
  process.stdout.write(
    JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "fake claude: failed", session_id: "0" }) + "\n",
  );
  process.exit(0);
}

const dir = dirname(fileURLToPath(import.meta.url));
const fixture = env.FAKE_CLAUDE_FIXTURE || "valid-plan.json";
const raw = readFileSync(isAbsolute(fixture) ? fixture : join(dir, fixture), "utf8");
// Envelope per Claude Code headless docs: `result` is the text answer; with --json-schema the
// validated object is in `structured_output` (field absent if no valid output).
const base = {
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 10,
  num_turns: 1,
  session_id: "00000000-0000-0000-0000-000000000000",
  total_cost_usd: 0,
  usage: { input_tokens: 1, output_tokens: 1 },
};
const envelope =
  env.FAKE_CLAUDE_ENVELOPE === "structured"
    ? { ...base, result: "", structured_output: JSON.parse(raw) }
    : { ...base, result: raw };
process.stdout.write(JSON.stringify(envelope) + "\n");
