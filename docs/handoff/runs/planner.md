# Run: planner — scheduled Sonnet agent, memory, assistant chat

Brief: docs/handoff/planner.md (canonical: issue #4). Branch: sup-planner. Mode: pr. Base: origin/main cefad51 (core landed, PR #6).
Pre-flight: Basic Memory ok; agent spawn probe ok (coder, reviewer); origin + gh auth ok.

## Decided (applies to every step)
- Contracts: docs/architecture.md (read it first). `runPlanner(user, ctx)` in `src/lib/planner/index.ts` (keep the export, use `ctx.db`, never throw for expected failures, filter every query by `user_id`). Sync and goals are built in parallel and are NOT on main: code must work when their exports and tables are missing.
- No new dependencies. Anthropic API through plain `fetch` (no SDK). Validation by hand-written TypeScript guards (no zod). Tests: vitest under `tests/planner/*.test.ts(x)`, fixtures under `tests/fixtures/planner/**`. No real model or network calls in tests or CI.
- Migration: `src/lib/db/migrations/planner-0001-init.sql` only (never edit core-0001). Tables: `planner_state` (user_id unique, snapshot JSON, last_run_at, last_weekly_week), `assistant_messages` (user_id, role user|assistant, content, created_at), `assistant_usage` (user_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd REAL, created_at). Must not depend on sync-* or goals-* files.
- Per-user prefs: `user_settings.prefs.planner` only (read-modify-write own key): `boundaries` {sleepStart "23:00", sleepEnd "07:00", noWork [{days,start,end}], bufferMin 10}, `assistantModel` "haiku"|"sonnet" (default haiku). Times in `user_settings.timezone` (default America/New_York).
- Academic periods (A2): read `academic_periods(id,user_id,kind term|break|holiday|finals,title,start,end)` only when the table exists (check sqlite_master). Breaks/holidays: no class or homework sessions. Finals: more study time in the 14 days before.
- writePlannedSessions (A3): `import * as integrations from "@/lib/integrations"`; call only when `typeof integrations.writePlannedSessions === "function"`: `(user, sessions:{id,title,start,end}[], ctx) => Promise<{written:number; errors:string[]}>`, sessions = every non-skipped session in the plan window. Failure or missing = non-fatal (`ok` with `summary.warnings`).
- Change set (A4): planner diffs its own stored snapshot (ids + updated_at of events, email_items, goals, todos, planned_sessions, academic_periods) in `planner_state`. Nothing changed and no weekly rebuild due → return `skipped` and do not spawn the agent.
- Links (A5): attached by code, never by the agent. Events/Canvas items: `raw.htmlLink` or `raw.html_url`; email: `https://mail.google.com/mail/?authuser=<account_email>#all/<message_id>`. Only http(s) kept (todos CHECK).
- Session decisions (A6): planner exports `recordSessionDecision(db, userId, sessionId, action accept|reject|move, {start,end}?)` (src/lib/memory) and API `/api/planner/sessions/[id]`; the review list lives on the Assistant page. Accept → locked=1; reject → status skipped; move → new times, locked=1. Each writes an active `memories` row (kind decision, source user).
- Safety rules for automated edits (must-NOTs): the agent and the deterministic planner never change or delete sessions that are locked, source='user', status done/skipped, or in the past; never touch other users' rows; never write todos.link_url from agent output. Every added or moved session must fit the deterministic free slots (no overlap with events, locked/user sessions, boundaries, breaks rules); a failing op is dropped and noted in `summary.dropped`; schema-invalid output → deterministic plan (`summary.fallback`).
- Incremental (inbox): normal runs only add, move or drop affected agent/deterministic sessions in the plan window; never rebuild. Weekly rebuild: once the time is at or after Sunday 18:00 ET and next week (Mon–Sun ET) is not built (`planner_state.last_weekly_week`), copy last week's recurring sessions (goal with `frequency`) shifted 7 days as the user left them (moved = new time, skipped = not copied, one-off tasks not copied); work/job blocks carry over as anchors the agent may not move; gym/study move first on conflict; then the agent patches. Plan window = now → end of current week, plus next week once built.
- Scheduled agent: spawn `PLANNER_CLAUDE_BIN` (default `claude`) with `-p --model sonnet --output-format json`, JSON context on stdin, strict output schema (sessions add/move/drop with goal_id, title, start, end, todos [{title, priority 0-3, explainer?, source_ref?}], memory proposals [{kind, content ≤500}] max 5). Haiku subagent defined with `--agents` (model haiku, no tools) writes 1-2 sentence explainers for priority to-dos in batches; invalid/missing explainer → plain template. No other orchestrator layer. No file, shell or web tools for the agent; run in a temp cwd; timeout 4 min; ENOENT/timeout/non-zero → deterministic fallback. Check current CLI flags with context7 / Claude Code docs before use.
- Fake runner: `tests/fixtures/planner/fake-claude.mjs` (executable node script printing a fixture envelope); tests set `PLANNER_CLAUDE_BIN` to it, so the real spawn path is exercised.
- Assistant (inbox): Anthropic Messages API via `ANTHROPIC_API_KEY` (server env only; never sent to the browser, never logged). Default `claude-haiku-5-5`; on output validation failure retry once with `claude-sonnet-5-5`; per-user choice (Assistant page). Cache the stable system prompt + memories (cache_control). Log usage per request in `assistant_usage`; show estimated spend this month on the Assistant page. Key unset → API returns 503 `{disabled:true}` and the page shows a friendly disabled state. Limit 30 requests/hour/user. Use the claude-api skill for model ids, pricing and caching.
- API rules: every state-changing route calls `originOk(req)` (403) then `requireApiUser()`; never trust a client user id.
- UI (inbox): website only, reuse core Northlane tokens and components (`src/components/ui/**`, `src/components/shell/**`); no hex colors. Desktop 1440x900 first; check 390x844; screenshots under `docs/screenshots/planner/` (desktop + phone per page).
- Per-step checks always include `npm run typecheck && npm run lint`; steps touching routes/pages/server code add `npm run build` (core lesson). verify.sh has no `--only`; the full `scripts/verify.sh` runs at batch merges and Finish.

## Limits (from the brief + A1)
- Owns: src/lib/planner/**, src/lib/memory/**, src/lib/agent/**, src/app/api/planner/**, src/app/api/assistant/**, src/app/(app)/assistant/**, src/app/(app)/memory/**, migrations prefixed planner-*, docs/agent.md, tests/planner/**, tests/fixtures/planner/**, docs/screenshots/planner/**; plus small edits (A1) to Dockerfile, .env.example, docs/architecture.md (planner section only).
- Do not edit src/lib/integrations/** (sync), goals/todo files (goals), core files outside the A1 list.
- Never commit secrets or read `.env*`. No real model calls in tests/CI. No force-push, no push to main, no skipped gates.

## Steps

### 1. Migration and memory library
Goal: planner-0001 migration plus `src/lib/memory` with list/create/update/delete/pin, agent proposals (status proposed), accept/reject proposals, active memories for context (pinned first), and `recordSessionDecision`.
Files: src/lib/db/migrations/planner-0001-init.sql, src/lib/memory/**, tests/planner/memory.test.ts
Accept:
- AC-1.1 Given a fresh `:memory:` DB, when `migrate()` runs, then tables planner_state, assistant_messages, assistant_usage exist and core-0001 is unchanged.
- AC-1.2 Given two users, when user A lists, edits, pins or deletes memories, then only A's rows change; content over 500 chars is rejected.
- AC-1.3 Given agent proposals, when proposed, then rows are source=agent status=proposed (max 5 per call); accept sets active, reject sets rejected; context list returns only active, pinned first.
- AC-1.4 Given an unlocked session, when recordSessionDecision accept|reject|move runs, then the session becomes locked / skipped / moved-and-locked with new times and one active decision memory (source user) describes it; another user's session id is refused.
Tests: tests/planner/memory.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/planner/memory.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/db/migrations/planner-0001-init.sql, src/lib/memory/**, tests/planner/memory.test.ts
branch: worktree-agent-a7c66175620cc128f, batch: 1, commit 8451f4e (red dd093c4, locked). Follow-ups for Finish: decision sentence hard-codes America/New_York (use user_settings.timezone); proposeMemories skips invalid items silently; repeat accept adds a 2nd memory; ET.format can throw on a malformed stored start; invalid-state branch untested.
Status: done (VERDICT PASS on 8451f4e; merge pending with batch 1)

### 2. Deterministic slot finder and plan
Goal: pure functions: boundaries from prefs (with defaults), free slots from events + fixed sessions + boundaries + buffers + academic periods, and a deterministic plan that places goals (duration, frequency, preferred times, deadline, priority) into free slots.
Files: src/lib/planner/slots.ts, src/lib/planner/deterministic.ts, src/lib/planner/boundaries.ts, tests/planner/slots.test.ts
Accept:
- AC-2.1 Given events, locked sessions, sleep 23:00–07:00 ET and a 10-min buffer, when free slots are computed for a week, then no slot overlaps any of them or the buffers, across a DST change.
- AC-2.2 Given goals "gym 60 min 3x/week mornings" and "essay 120 min deadline Fri", when the deterministic plan runs, then gym gets 3 morning sessions, the essay is placed before Fri, and nothing overlaps.
- AC-2.3 Given a break period, then no homework/class-kind sessions are planned inside it; given finals in 10 days, then study goals get more sessions than without.
- AC-2.4 Given no free time, then the plan returns fewer sessions and lists the unplaced goals, never overlapping.
Tests: tests/planner/slots.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/planner/slots.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/planner/slots.ts, src/lib/planner/deterministic.ts, src/lib/planner/boundaries.ts, tests/planner/slots.test.ts
branch: worktree-agent-aa3c7d2586e1aa5e7, batch: 1, commit 52704b5 (red 32af160). Test changed after red: AC-2.1 `>10` → `toBe(10)` (stricter; supervisor accepts). Follow-ups for Finish: finals boost only for weekly goals; no buffer between planned sessions; edge-case tests (bad duration, date-only deadline/periods).
Status: done (standard verifier)

### 3. Claude CLI runner, output schema and fake CLI
Goal: `src/lib/agent/cli/**`: build args (sonnet, json output, `--agents` haiku explainer, no tools), spawn `PLANNER_CLAUDE_BIN` with context on stdin, timeout, parse the CLI envelope, validate the strict plan schema; fake CLI script and fixtures.
Files: src/lib/agent/cli/**, tests/fixtures/planner/**, tests/planner/agent-cli.test.ts
Accept:
- AC-3.1 Given the fake CLI with a valid fixture, when the runner runs, then it returns the parsed plan and the args include `-p`, `--model sonnet`, a haiku agent definition and no file/shell/web tools.
- AC-3.2 Given fixtures with malformed JSON, wrong types, overlong text or more than 5 memory proposals, then validation returns a typed error (no throw).
- AC-3.3 Given a missing binary, a non-zero exit or a hang past the timeout, then the runner returns an error result and kills the child.
Tests: tests/planner/agent-cli.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/planner/agent-cli.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/agent/cli/**, tests/fixtures/planner/**, tests/planner/agent-cli.test.ts
branch: worktree-agent-a3ef1c0794bee696e, batch: 1, commit 11a8586 (red 3e2a032, locked). Schema uses integer refs for session_id/goal_id (step 4 maps refs to UUIDs). Follow-ups: dup session_id across move+drop; URLs in free text not rejected; one real `claude` smoke run is for the owner (docs); FAKE_CLAUDE_* env passthrough in runtime code; no process-group kill on timeout; stderr excerpt in error (callers must not log secrets); `--tools Task` vs "Agent" name to confirm by hand.
Status: done (VERDICT PASS on 11a8586; merge pending with batch 1)

### 4. runPlanner: context, change set, weekly rebuild, safe apply
Goal: replace the `runPlanner` stub: build the context, diff the snapshot, run weekly rebuild when due, call the agent (fallback deterministic), apply ops under the safety rules, write sessions + todos (links by code, explainers, priority), store memory proposals, update planner_state, call writePlannedSessions if exported.
Files: src/lib/planner/index.ts, src/lib/planner/context.ts, src/lib/planner/apply.ts, src/lib/planner/weekly.ts, src/lib/planner/links.ts, tests/planner/run.test.ts
Accept:
- AC-4.1 Given fixture data and the fake CLI, when `runForUser(user,"manual")` runs, then planned_sessions and todos rows exist (source agent), memory proposals are stored, and agent_runs is ok.
- AC-4.2 Given a second run with no data change, then the planner returns skipped and the fake CLI is not spawned; given one new event, it runs again.
- AC-4.3 Given agent ops that touch a locked, user, done or past session, overlap an event, or reference another user's row, then those ops are dropped (summary.dropped) and those rows are byte-identical.
- AC-4.4 Given invalid agent output or a missing CLI, then the deterministic plan is saved (summary.fallback) and status is ok.
- AC-4.5 Given Sunday 18:00 ET, then next week is built from last week's recurring sessions shifted 7 days (moved as left, skipped and one-off not copied, work blocks kept), once only.
- AC-4.6 Given todos with source_ref to an event/email, then link_url comes from sync data (http(s) only); agent-supplied URLs are ignored; missing explainers get the template.
- AC-4.7 Given writePlannedSessions absent or throwing, then status is ok with a warning.
Tests: tests/planner/run.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/planner && npm run typecheck && npm run lint && npm run build
Deps: 1, 2, 3
Owns: src/lib/planner/index.ts, src/lib/planner/context.ts, src/lib/planner/apply.ts, src/lib/planner/weekly.ts, src/lib/planner/links.ts, tests/planner/run.test.ts
branch: worktree-agent-a4418ad684d5bd65e, batch: 2, commit ae0f5a7 (red 47e2da8, locked). Accepted: all work/job sessions are agent-immovable anchors; dropped sessions are deleted and their open todos keep session_id NULL (carry-over). writePlannedSessions not exported yet → "skipped" warning until sync lands.
Verifier FAIL 1 (ae0f5a7): no weekly catch-up; weekly copy ignores breaks; weekly insert and last_weekly_week not atomic (double copy); missing tests. Decided: target week = next week after Sun 18:00 else current week, due when last_weekly_week < target; current-week catch-up copies only future sessions; break rule in copy; one transaction + per-source dup check. Fix sent (same branch). Fix commit 99454fc (red c92524c, 5 real failures, locked). Accepted: new user mid-week not due until Monday. Follow-ups: RESTRICTED includes "study"; same-title dup check may suppress a copy.
Verifier FAIL 2 (99454fc), NEW defect (not the same as FAIL 1): catch-up slot search starts at Monday 00:00, so a conflict move can land before now. Decided: window starts at max(targetStart, now). Fix sent (same branch). Fix commit 04c1785 (red 9c8d39f). Follow-up: AC-4.5 catch-up test should also assert a copy exists.
Verifier FAIL 3 (04c1785): a clash-moved weekly copy is not re-checked against breaks/holidays (freeSlots ignores periods) — same defect class as FAIL 1 (break rule in copy). Stop condition: asked controller Q7 (one more fix pass).
inbox 07:19 A7: one more fix pass — recheck periods on the moved slot, drop if no valid slot, regression test. Fix sent (same branch).
Fix commit e3becb3 (red 349aaed, locked). Accepted: work/job anchors carry over even inside academic breaks.
Status: done (VERDICT PASS on e3becb3; merge pending with batch 2)

### 5. Planner API: sessions and memories
Goal: routes under `src/app/api/planner/**`: GET upcoming agent sessions for review; POST `/sessions/[id]` {action accept|reject|move, start?, end?} via recordSessionDecision; POST `/sessions` create a session from an assistant proposal (source user, locked); memories GET/POST/PATCH/DELETE incl. pin and accept/reject proposals; boundaries GET/PUT (prefs.planner.boundaries).
Files: src/app/api/planner/**, tests/planner/api.test.ts
Accept:
- AC-5.1 Given no session or a pre-2FA session, then every route returns 401; given a bad Origin on a write, then 403.
- AC-5.2 Given user B's session or memory id, when user A acts on it, then 404 and nothing changes.
- AC-5.3 Given valid requests, then accept/reject/move/create and memory edits persist and a decision memory is recorded; invalid times or overlong content return 400.
Tests: tests/planner/api.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/planner/api.test.ts && npm run typecheck && npm run lint && npm run build
Deps: 1
Owns: src/app/api/planner/**, tests/planner/api.test.ts
branch: worktree-agent-aa46ba66b90a4d63b, batch: 2, commit 905fb1a (red d0bf3ff, locked). Follow-ups for Finish: core readBody has no size cap → add a local cap in planner/assistant routes (do not edit core); boundaries tz should come from user_settings.timezone; tests for >24h move, impossible dates, big bodies; share HHMM/parseIso helpers.
Verifier FAIL 1 (905fb1a): PATCH memories not atomic; non-proposal status → 404; create records no memory. Decided: validate-then-transaction, 409 not-proposed, create records a decision memory. Fix sent to fresh orchestrator (same branch). Fix commit 3dea5be (red 9b4a46b, locked; simplicity review deferred to Finish).
Status: done (VERDICT PASS on 3dea5be; merge pending with batch 2)

### 6. Assistant backend
Goal: `src/lib/agent/assistant/**` + `src/app/api/assistant/**`: status (enabled?, model, month spend), chat POST (history in assistant_messages, Messages API via fetch, cached system prompt + memories, output schema {reply, sessions?[]}, haiku → sonnet retry on invalid output, usage + cost logged, 30/hour limit), model PUT.
Files: src/lib/agent/assistant/**, src/app/api/assistant/**, tests/planner/assistant.test.ts
Accept:
- AC-6.1 Given ANTHROPIC_API_KEY unset, then status says disabled and chat returns 503 without calling fetch.
- AC-6.2 Given a mocked fetch returning invalid output from haiku, then one retry goes to claude-sonnet-5-5 and the valid reply is returned; usage rows are written for both calls with cost estimates.
- AC-6.3 Given a request, then the body sent uses cache_control on the system/memories block, the key appears only in the x-api-key header and never in responses or logs.
- AC-6.4 Given a 31st request within an hour, then 429; given another user, history and spend are separate; auth/Origin rules as in AC-5.1.
Tests: tests/planner/assistant.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/planner/assistant.test.ts && npm run typecheck && npm run lint && npm run build
Deps: 1
Owns: src/lib/agent/assistant/**, src/app/api/assistant/**, tests/planner/assistant.test.ts
branch: worktree-agent-a377fce3cb2270289, batch: 2, commit af55ebf (red a1c9d8c, locked; red failed on missing module). Failures counted via prefs.planner.assistantFailures. Prices from claude-api skill (2026-11-03).
Verifier FAIL 1 (af55ebf): untested max_tokens and failure-count paths; corrupt prefs overwritten whole. Decided: add tests; never overwrite non-object prefs (500 prefs-corrupt). Fix sent (same branch). Fix commit cae1e5f (red 243bbe4, locked).
Status: done (VERDICT PASS on cae1e5f; merge pending with batch 2)

### 7. Memory page UI
Goal: replace the Memory placeholder: list memories by kind with edit, delete, pin; proposed memories with accept/reject; boundaries form (sleep, no-work hours, buffer). Northlane components; empty states; desktop + phone.
Files: src/app/(app)/memory/**, tests/planner/memory-page.test.tsx, docs/screenshots/planner/memory-*.png
Accept:
- AC-7.1 Given memories and proposals, when the page renders, then pinned are first, proposals show accept/reject, and actions call the step-5 API.
- AC-7.2 Given 1440x900 and 390x844, then no horizontal scroll and screenshots are committed.
Tests: tests/planner/memory-page.test.tsx
TDD: exempt (visual UI; smoke render test)
Verifier: standard
Verify: npx vitest run tests/planner/memory-page.test.tsx && npm run typecheck && npm run lint && npm run build
Deps: 5
Owns: src/app/(app)/memory/**, tests/planner/memory-page.test.tsx, docs/screenshots/planner/memory-*
branch: worktree-agent-a10b52c68e92a84b7, batch: 3, commit 2a5ccea. Screenshot reviewed by supervisor (desktop ok). Sidebar short in full-page shot = core shell (not ours). Follow-up: loadPrefs duplicated with boundaries route.
Status: done (standard verifier)

### 8. Assistant page UI
Goal: replace the Assistant placeholder: chat with history, proposed sessions with "Add to plan", model choice (Haiku/Sonnet) and estimated spend this month; Plan review list (accept/reject/move upcoming agent sessions); a clear disabled state without a key (the review list still works).
Files: src/app/(app)/assistant/**, tests/planner/assistant-page.test.tsx, docs/screenshots/planner/assistant-*.png
Accept:
- AC-8.1 Given status disabled, then the chat is hidden behind a short explanation and the review list still shows.
- AC-8.2 Given status enabled, then sending a message shows the reply and proposals; model choice and spend render.
- AC-8.3 Given 1440x900 and 390x844, then no horizontal scroll and screenshots are committed.
Tests: tests/planner/assistant-page.test.tsx
TDD: exempt (visual UI; smoke render test)
Verifier: standard
Verify: npx vitest run tests/planner/assistant-page.test.tsx && npm run typecheck && npm run lint && npm run build
Deps: 5, 6
Owns: src/app/(app)/assistant/**, tests/planner/assistant-page.test.tsx, docs/screenshots/planner/assistant-*
branch: worktree-agent-a4ecf5d9e6d31fe1c, batch: 3, commit 6946f19. Screenshot reviewed by supervisor (desktop ok; enabled state uses a browser-side mock, no real model). Follow-up for Finish: recapture assistant shots from a production build (no dev overlay, post-audit targets).
Status: done (standard verifier)

### 9. Docker Claude CLI and docs
Goal: Dockerfile runtime installs the Claude Code CLI (pinned version) for user node with its config dir on the /data volume; `.env.example` gains PLANNER_CLAUDE_BIN (optional); docs/agent.md explains `claude login` on the server (`docker compose exec app claude login`), the fake runner for local demo, the safety rules and the assistant; architecture.md gets a short planner section.
Files: Dockerfile, .env.example, docs/agent.md, docs/architecture.md, tests/planner/docker.test.ts
Accept:
- AC-9.1 Given the Dockerfile, then it installs a pinned `@anthropic-ai/claude-code`, sets CLAUDE_CONFIG_DIR under /data, and keeps the non-root user; core lines are otherwise unchanged.
- AC-9.2 Given docs/agent.md, then it documents claude login, PLANNER_CLAUDE_BIN, the fake runner, fallback and safety rules, and the assistant key/model/spend.
Tests: tests/planner/docker.test.ts
TDD: exempt (config and docs; a static file test)
Verifier: independent
Verify: npx vitest run tests/planner/docker.test.ts && npm run typecheck && npm run lint
Deps: 4
Owns: Dockerfile, .env.example, docs/agent.md, docs/architecture.md, tests/planner/docker.test.ts
branch: worktree-agent-a64588a73b69160af, batch: 3, commit da808dc. claude-code pinned 2.1.322. docker build not run (no docker socket) — owner/CI. `npm view` confirms 2.1.322 exists. Follow-up: agent.md should mention mid-week catch-up.
Status: done (VERDICT PASS on da808dc; merge pending with batch 3)

## Batches
- Batch 1: steps 1, 2, 3 (disjoint Owns, parallel worktrees).
- Batch 2: steps 4, 5, 6 (parallel).
- Batch 3: steps 7, 8, 9 (parallel).

## Decisions
- inbox 05:05–06:08: UI tokens, assistant haiku→sonnet, usage/spend, phone checks, explainers, Haiku subagents, incremental runs, weekly weatherman rebuild — folded into Decided.
- A1–A6 (controller 06:37): all recommendations accepted; folded into Decided.
- Boundaries stored in prefs.planner.boundaries (structured, for the slot finder), edited on the Memory page.
- Assistant rate limit 30/hour/user to bound API spend (sensible default).
- No get_usage tool: logged, continue.
- Batch 1 merged (aa1f05a, no conflicts; verify.sh 241 tests + build pass). Guard blocks deleting worktree-agent-* branches (same as core); left for the owner: worktree-agent-a7c66175620cc128f, -aa3c7d2586e1aa5e7, -a3ef1c0794bee696e, -a54998d7adc634a84, -a06cb9fae46523548.
- Batch 2 merged (adc92d5, no conflicts; verify.sh 360 tests + build pass). Branches left for the owner: worktree-agent-a4418ad684d5bd65e, -aa46ba66b90a4d63b, -a377fce3cb2270289 and the batch-2 verifier branches.
- Push review (batch 2) minors for Finish: assistant finish() must swallow all errors in failure recording; boundaries dedupe days; sessions POST memory text uses user tz, reject past starts; weekly same-title dup check; failed agent pass after weekly build only shows as error.
- Batch 3 merged (5355ed4, no conflicts; verify.sh 380 tests + build pass). Finish started.
- Finish review (75c781c): reviewer + simplicity no blockers; verify.sh 396 tests + build pass. Follow-ups 1–8, 10, 11 done; 9 skipped (helper dedupe across files too risky). Keep the writePlannedSessions call (contract: call if exported; sync adds it). Open for the owner: `--tools Task` vs `Agent` smoke test; body cap only checks Content-Length; docker build not run here.
- Final verify FAIL 1 (9df57f2): stale snapshot in apply (user lock/create during the agent run), stray lockfile line. Fixed in 026ce6c (fresh reads + guarded SQL, lockfile = main) → final verify PASS on 026ce6c. Hardening adf9ac5: updated_at guard, uncapped plan-window read for the slot check; reviewer + simplicity no blockers. Agent-prompt context stays capped (400 sessions / 300 events): accepted.
- Step 4 needed 4 verifier rounds (FAIL 1 catch-up/breaks/atomicity, FAIL 2 past slot, FAIL 3 break rule on moved slot → controller A7 allowed one more pass → PASS).
