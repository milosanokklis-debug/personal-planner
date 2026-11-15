#!/usr/bin/env node
// Fake critic CLI. Never calls a model. Prompt convention: each calendar appears under a line `=== Calendar <L> ===`.
// Env: FAKE_CRITIC_LOG (jsonl of {args, stdin, home, configDir}), FAKE_CRITIC_REPLIES (JSON array of kinds), FAKE_CRITIC_STATE
// (counter file), FAKE_CRITIC_CRITERIA (comma ids). Kinds: "valid" (default when past the end), "malformed" (invalid schema),
// "notjson" (structured_output is a string), "ratelimit" (stderr + exit 1), "fail" (stderr "boom", exit 1).
// Valid structured_output = {results:[{label, scores:{<id>:int 1-5}, defects:[], stress_scenarios:[]}]}; c1 = letter index % 5 + 1, c2 = floor(index/5) + 2, each further id +1 (unique per label up to 25).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const env = process.env;
let stdin = "";
for await (const c of process.stdin) stdin += c;
if (env.FAKE_CRITIC_LOG) appendFileSync(env.FAKE_CRITIC_LOG, JSON.stringify({ args: process.argv.slice(2), stdin, home: env.HOME, configDir: env.CLAUDE_CONFIG_DIR }) + "\n");
const replies = env.FAKE_CRITIC_REPLIES ? JSON.parse(readFileSync(env.FAKE_CRITIC_REPLIES, "utf8")) : [];
let n = 0;
if (env.FAKE_CRITIC_STATE) {
  n = existsSync(env.FAKE_CRITIC_STATE) ? Number(readFileSync(env.FAKE_CRITIC_STATE, "utf8")) : 0;
  writeFileSync(env.FAKE_CRITIC_STATE, String(n + 1));
}
// FAKE_CRITIC_STRESS = path to a JSON array used as every result's stress_scenarios (default []).
// Extras: FAKE_CRITIC_SCORE (every score = that int), FAKE_CRITIC_DEFECT (text of one defect per calendar, criterion = first id).
const kind = replies[n] ?? "valid";
if (kind === "ratelimit") { process.stderr.write("rate limit exceeded\n"); process.exit(1); }
if (kind === "fail") { process.stderr.write("boom\n"); process.exit(1); }
const labels = [...stdin.matchAll(/^=== Calendar (\S+) ===$/gm)].map((m) => m[1]);
const ids = (env.FAKE_CRITIC_CRITERIA ?? "c1").split(",");
let out;
if (kind === "malformed") out = { results: labels.map((label) => ({ label, scores: { [ids[0]]: 9 } })) };
else if (kind === "notjson") out = "not an object";
else out = { results: labels.map((label) => ({ label, scores: Object.fromEntries(ids.map((i, j) => { const k = label.charCodeAt(0) - 65; return [i, env.FAKE_CRITIC_SCORE ? Number(env.FAKE_CRITIC_SCORE) : Math.min(5, j === 0 ? (k % 5) + 1 : Math.floor(k / 5) + 1 + j)]; })), defects: env.FAKE_CRITIC_DEFECT ? [{ criterion: ids[0], text: env.FAKE_CRITIC_DEFECT, phase_hint: null, ...(env.FAKE_CRITIC_REF ? { block_ref: env.FAKE_CRITIC_REF, start: env.FAKE_CRITIC_REF } : {}) }] : [], stress_scenarios: env.FAKE_CRITIC_STRESS ? JSON.parse(readFileSync(env.FAKE_CRITIC_STRESS, "utf8")) : [] })) };
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "0", result: "", structured_output: out, total_cost_usd: 0.5, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } }) + "\n");
