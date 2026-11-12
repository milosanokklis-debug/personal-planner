# assistant-cli — Assistant falls back to the Claude Code subscription when no API key

## Idea (owner's words)
"I don't have my API key until the end of the week. can you have a fallback for the site which uses my max account?"
"You do not have to have the lock on this, I am the only user, implement this solution"

## This part
- When `ANTHROPIC_API_KEY` is unset or empty, the Assistant page and `/api/assistant` stay enabled and run each ask through the server's logged-in Claude Code CLI (`claude -p`, the owner's Max subscription), reusing the planner's existing CLI runner (src/lib/agent/**) rather than a new spawner. No per-user lock: any signed-in user may use it.
- Model: Sonnet via `--model sonnet` for the CLI path (the API path keeps its Haiku-first, Sonnet-retry behavior unchanged).
- Same prompt, same strict JSON output schema and the same validation as the API path; on invalid output retry once, then show a clear error. Proposed schedule changes still go through the existing apply path (locked sessions untouched, decisions recorded to memory).
- Timeouts suited to CLI startup (e.g. 120s), a visible "thinking" state in the UI, and a small badge on the Assistant page saying which backend answered ("Claude Code subscription" vs "API key").
- Usage: log CLI asks in the existing usage log with backend=cli and cost 0; the spend panel shows API spend only and notes subscription asks separately.
- When the key is set, behavior is exactly as today (API path). If neither the key nor a logged-in CLI is available, show the existing graceful "unavailable" message.
- Never shell out with user text in a command string: pass the prompt via stdin or argv array, no shell.
- Tests with the fake CLI runner (no real model calls): key unset → CLI path used; key set → API path; invalid CLI output → retry then error; apply path honours locked sessions.
- Update docs/agent.md: the fallback, `claude login` on the server, and that subscription limits apply.

## SCOPE+ (controller, 2026-11-12)
CLI is fallback only: use the API when the key is set; switch to the CLI only if the key is unset, or the API call fails with auth 401/403, a billing/credit error, or network/5xx after one retry.

## Done means
With no API key, an Assistant ask in the UI is answered via the fake CLI runner in tests and the real CLI path is documented; with a key, nothing changes (except the fallback on auth/billing/network failure); verify.sh green.

Owns: src/lib/agent/**, src/lib/planner/assistant*, src/app/api/assistant/**, src/app/(app)/assistant/**, tests/planner/assistant*, docs/agent.md
After: rebrand
Mode: pr
Tier: sonnet — reuses the existing CLI runner and validation; small, well-bounded change
