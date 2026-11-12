# Run: assistant-cli — Assistant falls back to the Claude Code CLI

Brief: docs/handoff/assistant-cli.md (canonical: issue #13). Branch: sup-assistant-cli. Mode: pr. Base: origin/main at 4102db6 (rebrand merged).
Pre-flight: Basic Memory ok. Note: the brief only existed on local main (commit 78d5bf3, unpushed); copied into this branch.

## Decided
- Backend choice per ask in `chat()` (src/lib/agent/assistant/index.ts): key set and non-empty → API path first, exactly as today. Key unset/empty → CLI path directly. Key set but the API call fails with 401/403, a billing/credit error (HTTP 402, or 400 whose error message mentions credit/billing), or a network error / 5xx that persists after ONE retry of the same call → fall back to the CLI. Other failures (400 bad request, 429, max_tokens, invalid JSON output) do NOT fall back: they keep today's behaviour (Haiku→Sonnet retry on invalid output, then 502).
- `callModel` today returns `{ok:false}` with no reason: extend it to return a failure kind (`auth|billing|network|other`) without leaking the key or response bodies.
- `assistantEnabled()` stays "API key set". Add `cliAvailable()` (true when the binary can be spawned: PLANNER_CLAUDE_BIN or `claude`; checked lazily on first CLI use — a spawn error `ENOENT` or a not-logged-in error exit gives the existing "Assistant unavailable"/disabled message). GET returns `enabled` = key set OR CLI usable path configured, plus `backend: "api"|"cli"` (the one that would be used next) and `cliAsks` (month count). If no key and the CLI is missing (ENOENT), POST returns the existing 503 `{disabled:true}`.
- CLI runner: add `runClaudeChat({bin?, system, messages, timeoutMs})` in src/lib/agent/cli/ beside `runClaude`, reusing `childEnv`, the temp-cwd, process-group kill, output caps and the envelope parsing. Differences: `--model sonnet`, no `--agents`, `--tools ""`-equivalent (no tools: pass `--tools` empty or omit Task; verify against the existing fake-claude contract), `--json-schema` for `{reply, sessions?}` (same shape and limits as the API prompt), timeout 120000 ms. The prompt (system prompt + memories + schedule + history + the new message) goes on stdin as text; argv only has fixed flags. No user text in argv, no shell. Memories/events remain labelled untrusted data. Parse with the existing `parseReply`. Invalid output → retry once → then null (502 with a clear error).
- `Reply` gains `backend: "api"|"cli"` returned by POST so the UI badge shows who answered; stored history is unchanged (no schema change, no migration: Owns excludes src/lib/db).
- Usage log (no migration): CLI asks insert an `assistant_usage` row with model `claude-code-cli`, all token counts 0, cost_usd 0. `monthSpend` is unchanged (sums cost, so API only). New `monthCliAsks()` counts rows with model `claude-code-cli`.
- Rate limit (30/hour, failures counted) applies to the CLI path too. No per-user lock.
- UI: badge on the Assistant page "Claude Code subscription" / "API key" (from the last reply, else the GET `backend`); spend panel shows API spend plus a line "N asks via Claude Code subscription (not billed)". Keep the existing "Thinking…" status; when the backend is the CLI say "Thinking… (Claude Code can take up to 2 minutes)". Unavailable (disabled) state keeps today's copy.
- CLI-path tests use a fake script written under a temp dir and pointed to by PLANNER_CLAUDE_BIN (see tests/planner/agent-cli.test.ts and tests/fixtures/planner/fake-claude.mjs for the contract; do not edit the fixture, write test-local scripts in tests/planner/assistant-cli*.test.ts). Clear ANTHROPIC_API_KEY in those tests; fetch is mocked as in tests/planner/assistant.test.ts.

## Limits
- Owns: src/lib/agent/**, src/lib/planner/assistant*, src/app/api/assistant/**, src/app/(app)/assistant/**, tests/planner/assistant*, docs/agent.md.
- No new deps, no secrets, no DB migration, no real model calls in tests, no force-push, no push to main, no skipped gates. Existing assistant tests (tests/planner/assistant*.test.ts*) must stay green.

## Steps
### 1. CLI chat backend and fallback rules — status: done
Goal: `chat()` answers via the CLI when the key is unset, and falls back from the API on auth/billing/network failure only.
Files: src/lib/agent/cli/index.ts, src/lib/agent/assistant/index.ts, src/app/api/assistant/route.ts, tests/planner/assistant-cli.test.ts.
Accept:
- AC-1.1 Given ANTHROPIC_API_KEY unset and a fake CLI returning a valid reply, when POST /api/assistant, then 200 with the reply, backend "cli", fetch never called, and one usage row model `claude-code-cli` with cost 0.
- AC-1.2 Given the key set and a successful API reply, when POST, then the API path is used, the CLI is never spawned, backend "api".
- AC-1.3 Given the key set and the API returning 401, 403, 402, a credit-balance 400, a thrown network error, or 5xx twice (one retry), when POST, then the CLI answers with backend "cli". Given 429, a plain 400, or invalid JSON output, then no CLI is spawned and today's behaviour holds.
- AC-1.4 Given the CLI returns invalid output twice, when POST, then exactly two CLI spawns and a 502 with a clear error; a first-invalid second-valid output returns 200.
- AC-1.5 Given no key and no CLI binary (ENOENT), when POST, then 503 `{disabled:true}`; when GET, then enabled false.
- AC-1.6 Given a user prompt with shell metacharacters (`$(x); \`y\``), when the CLI path runs, then the text is only in stdin, never in argv, and no shell is used.
- AC-1.7 Given a reply proposing sessions, when the user applies one that overlaps a locked session through the existing apply path, then the locked session is untouched (existing behaviour; test pins it for a CLI-sourced proposal).
- AC-1.8 The 30/hour limit counts CLI asks and failures; the CLI child env contains no ANTHROPIC_API_KEY.
Tests: tests/planner/assistant-cli.test.ts
TDD: required
Verifier: independent
Verify: npm run typecheck && npx vitest run tests/planner/assistant
Deps: none
Owns: src/lib/agent/**, src/lib/planner/assistant*, src/app/api/assistant/route.ts, tests/planner/assistant-cli.test.ts
Status: done (commit c0d5c02; RED 2fc9872; reviewers ran; independent verifier PASS)

### 2. UI badge, spend note, docs — status: done
Goal: the page shows which backend answered, subscription asks separately from spend, and docs/agent.md documents the fallback.
Files: src/app/api/assistant/route.ts (GET fields only if not done), src/app/(app)/assistant/assistant-client.tsx, tests/planner/assistant-cli-page.test.tsx, docs/agent.md.
Accept:
- AC-2.1 Given a POST reply with backend "cli", when rendered, then the badge reads "Claude Code subscription"; with "api" it reads "API key".
- AC-2.2 Given GET with cliAsks 3 and spend 0, then the spend panel shows API spend and "3 asks via Claude Code subscription".
- AC-2.3 Given the CLI backend while sending, then the thinking status mentions it can take up to 2 minutes.
- AC-2.4 docs/agent.md names the fallback rules (key unset, 401/403, billing, network/5xx), `claude login` on the server (`docker compose exec app claude login`), PLANNER_CLAUDE_BIN, Sonnet via `--model sonnet`, and that subscription limits apply; tests/planner/docker.test.ts still passes.
Tests: tests/planner/assistant-cli-page.test.tsx
TDD: exempt (UI + docs; component test added with the change, existing page tests stay green)
Verifier: standard
Verify: npm run typecheck && npx vitest run tests/planner
Deps: 1
Owns: src/app/(app)/assistant/**, src/app/api/assistant/route.ts, tests/planner/assistant-cli-page.test.tsx, docs/agent.md
Status: done (commit e5bcba6; reviewers ran, verify.sh green)

## Decisions log
- 2026-11-12: no get_usage check needed beyond tool availability; logged at batch start.
- Decision: a not-logged-in CLI exit gives 502 "Assistant unavailable" (the existing graceful message); only a missing binary gives 503 disabled.
- inbox 16:11Z: SCOPE+ applied (fallback-only semantics, see Decided).
