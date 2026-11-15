#!/usr/bin/env node
// Fake builder CLI. Never calls a model. Env: FAKE_BUILDER_LOG (jsonl of {args, stdin, cwd}), FAKE_BUILDER_REPLY (path to JSON
// file holding the structured_output; default {candidates: []}).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const env = process.env;
let stdin = "";
for await (const c of process.stdin) stdin += c;
if (env.FAKE_BUILDER_LOG) appendFileSync(env.FAKE_BUILDER_LOG, JSON.stringify({ args: process.argv.slice(2), stdin, cwd: process.cwd() }) + "\n");
// Extras: FAKE_BUILDER_STATE + FAKE_BUILDER_RATELIMIT_FIRST (first call: rate-limit error, exit 1); FAKE_BUILDER_TOUCH ("relpath=content", several joined by \u0001: write into cwd).
if (env.FAKE_BUILDER_STATE) {
  const n = existsSync(env.FAKE_BUILDER_STATE) ? Number(readFileSync(env.FAKE_BUILDER_STATE, "utf8")) : 0;
  writeFileSync(env.FAKE_BUILDER_STATE, String(n + 1));
  if (env.FAKE_BUILDER_RATELIMIT_FIRST && n === 0) { process.stderr.write("rate limit exceeded\n"); process.exit(1); }
}
if (env.FAKE_BUILDER_TOUCH) for (const t of env.FAKE_BUILDER_TOUCH.split("\u0001")) { const i = t.indexOf("="); const f = t.slice(0, i); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t.slice(i + 1)); }
const out = env.FAKE_BUILDER_REPLY ? JSON.parse(readFileSync(env.FAKE_BUILDER_REPLY, "utf8")) : { candidates: [] };
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "0", result: "", structured_output: out, total_cost_usd: 0.5, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } }) + "\n");
