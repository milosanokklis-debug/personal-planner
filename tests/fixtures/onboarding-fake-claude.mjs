#!/usr/bin/env node
// Fake claude CLI for onboarding estimate tests. Replies with FAKE_CLAUDE_OUT (JSON) as structured_output.
let stdin = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) stdin += c;
const out = JSON.parse(process.env.FAKE_CLAUDE_OUT ?? "{}");
process.stdout.write(
  JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: out, session_id: "0", total_cost_usd: 0, usage: { input_tokens: stdin.length > 0 ? 1 : 1, output_tokens: 1 } }) + "\n",
);
