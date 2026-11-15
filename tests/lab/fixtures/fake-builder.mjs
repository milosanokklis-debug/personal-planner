#!/usr/bin/env node
// Fake builder CLI. Never calls a model. Env: FAKE_BUILDER_LOG (jsonl of {args, stdin, cwd}), FAKE_BUILDER_REPLY (path to JSON
// file holding the structured_output; default {candidates: []}).
import { appendFileSync, readFileSync } from "node:fs";
const env = process.env;
let stdin = "";
for await (const c of process.stdin) stdin += c;
if (env.FAKE_BUILDER_LOG) appendFileSync(env.FAKE_BUILDER_LOG, JSON.stringify({ args: process.argv.slice(2), stdin, cwd: process.cwd() }) + "\n");
const out = env.FAKE_BUILDER_REPLY ? JSON.parse(readFileSync(env.FAKE_BUILDER_REPLY, "utf8")) : { candidates: [] };
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "0", result: "", structured_output: out, total_cost_usd: 0.5, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } }) + "\n");
