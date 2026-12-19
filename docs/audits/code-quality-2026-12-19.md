# Code quality audit: personal-planner (2026-12-19)

- **Main SHA audited:** `fc435443c369d0f2b5d494878b2151b3bb4d474d` (#202, "Projects view: show every project job as a subtask"). Pinned at the start; later merges are not covered.
- **PR range:** 114 PRs merged since 2026-10-20 (#6 to #202, merged 2026-11-12 to 2026-12-19), 70 of them from hub `ops/<job id>` branches. Their files cluster in `src/components/work-mode` (227 file changes), `src/app/api` (186), `src/lib/ops` (183), `src/app/(app)` (96) and `src/components/calendar` (96). Findings are weighted to those paths and judged on main.
- **Method:** counts with `rg`, `wc -l`, `gh pr list` and a TypeScript-AST function-length script, run by the main session; `npx knip` for unused code. Sonnet subagents read routes, catches, helpers and tests. Every file:line below was checked on the pinned SHA. At least 3 per area were re-read by hand.
- **Scope:** `src/` (520 files, 38,603 lines) and `tests/` (382 vitest files, 18 Playwright specs). `lab/` and `vendor/` are out of scope. The opsctl modules and ops-hub routes are covered by hub-audit (job 1cab2e42).

## Summary

| Area | Score /10 | Reason |
|---|---|---|
| Complexity, dead code, duplicates | 7 | knip finds 1 dead file, 62 unused exports and an unused dependency. There are 3 copies of `safeEq`, 3 of the client fetch-JSON wrapper and about 10 inline safe-JSON-parse copies. |
| Tests | 8 | 382 test files and 18 e2e specs, with no `.only`, no assertion-free test and every API route path referenced in tests. 39 of 173 `src/lib` files are imported by no test, including auth and attachment callers. |
| Error handling | 6 | About 19 of 182 `catch {}` blocks swallow real failures with no log, mostly in the sync paths. 6 routes return raw `e.message` to the client. 2 client fetches skip the `res.ok` check. |
| Security | 8 | All 112 routes authenticate (session, HMAC, service token, or public by design). 0 mutating routes lack an Origin check. Uploads are capped and safe from path traversal, and there is no `process.env` in client code. Gap: `/api/ops/*` and other unmatched APIs skip the Cloudflare Access check whenever a session cookie is valid. |
| Type safety | 8 | No real `: any` or `as any`, and 0 `@ts-ignore`. There are 14 `as unknown as`, 16 `eslint-disable` (4 without a reason) and 329 `as X` casts. |
| Size | 7 | Only 3 files exceed 400 lines, but 12 React components or functions exceed 165 lines. The longest is `TimeGrid` at 277. |

### Complexity

Counts:
- `npx knip`: 2 unused files in `src/`. One is truly dead; the other, `src/components/questions/question-stack.tsx`, is imported only by tests.
- knip also reports 62 unused exports, 28 unused exported types, and 1 unused dependency pair: `qrcode` / `@types/qrcode`, with 0 imports in `src/` or `tests/`.

Dead code:
- `src/components/home/door-card.tsx:3` `DoorCard`: the whole file has 0 references in `src/` or `tests/`.
- `src/lib/memory/index.ts:54` `proposeMemories` is a no-op "kept so callers need no change". It has 0 callers in `src/`; only 3 test files import it.
- `src/lib/triage/answer.ts:15` has an unused `opts` parameter, "kept for callers", silenced with `eslint-disable`.
- The `package.json:27` and `package.json:42` `qrcode` dependencies are unused.
- Exported but used only in their own file:
  - `src/lib/ops/tick.ts:43` `opsTick`
  - `src/lib/ops/activity.ts:24` `describeEvent`
  - `src/lib/ops/threads.ts:63` `flushThreadsFor`
  - `src/lib/agent/extractor.ts:119` `parseExtraction`

Duplicate helpers:
- **`safeEq` timing-safe compare (3 copies):**
  - `src/app/api/auth/google/callback/route.ts:10`
  - `src/app/api/integrations/google/callback/route.ts:12`
  - `src/app/api/documents/google/callback/route.ts:17`
- **Client fetch-JSON plus ok-or-error wrapper (3 copies):**
  - `src/components/work-mode/bits.tsx:88` `postJson`
  - `src/components/work-mode/timer-agent-section.tsx:114` `send`
  - `src/components/work-mode/hub-admin-auditors.tsx:33` `write`
- **Safe JSON parse (about 10 inline copies):** examples are `src/lib/wizard/index.ts:165`, `src/lib/triage/index.ts:208`, `src/lib/triage/actions.ts:50` and `src/lib/wizard/feeds.ts:12`.
- **Date formatters:**
  - `fmtDate` at `src/components/goals/goals-view.tsx:29`, `src/components/goals/suggestions.tsx:28` and `src/components/documents/documents-view.tsx:34`
  - `fmtShort` at `src/components/life/tasks-view.tsx:21` and `src/components/life/calendar-view.tsx:33`
  - Three different `hhmm` helpers: `src/lib/planner/place/place.ts:410`, `src/lib/planner/boundaries.ts:14` and `src/lib/agent/assistant/actions.ts:40`
- **Not a duplicate:** `src/lib/ops/hub.ts:47` `withHub` is the single hub seam (52 callers). Its `send` argument is used, for example at `src/lib/ops/hub-repos.ts:7`. The hub wrappers are in good shape.

### Tests

Counts:
- 382 vitest files and 18 Playwright specs.
- 0 `.only` and 0 `it.todo`.
- 4 conditional `test.skip`, all in e2e: `tests/e2e/planner-hidden.spec.ts:5`, `tests/e2e/work-mode-projects.spec.ts:73`, `tests/e2e/screenshots.spec.ts:13` and `tests/e2e/work-qa-flows.spec.ts:12`.
- 0 test files with no `expect(`/`assert`. The only match is a `.snap` file.

Assertion-free test blocks:
- A crude scan flagged 29 blocks with no inline `expect`. Every one I checked asserts through a helper, so none is confirmed assertion-free. Examples:
  - `tests/planner/full-schedule-fill.test.ts:100` calls `wellFormed`, which asserts at `tests/planner/full-schedule-fill.test.ts:85`.
  - `tests/work-mode/controls-panes.test.tsx:139` calls `isBusy`, which asserts at `tests/work-mode/controls-panes.test.tsx:38`.
  - `tests/sync/run-sync-decrypt.test.ts:103` calls `scenario`.

Mock-heavy tests:
- 184 test files use `vi.mock` and 74 use `toHaveBeenCalled*`, with 277 call assertions in total.
- No file asserts only on mocks.
- The most call-heavy file is `tests/core/polling-budget.test.ts`, with 7 `toHaveBeenCalled` assertions out of 10 expects. That fits a polling-budget test.

Untested modules:
- Coverage by import: 39 of 173 `src/lib` files are imported by no test.
- The ones that matter most: `src/lib/ops/job-attachments.ts` (the machine and service-token caller at `src/lib/ops/job-attachments.ts:19`), `src/lib/auth/session-list.ts`, `src/lib/auth/local.ts`, `src/lib/ops/timer-agents.ts`, `src/lib/ops/commands.ts` and `src/lib/integrations/google/oauth.ts`.
- Some of these may be covered through route tests.
- All 112 route directories are referenced by a test path or import. This is a heuristic and may overstate coverage.

### Error handling

Counts:
- 182 `catch {` blocks in 117 files, plus 35 `.catch(() => undefined|null|{})`.
- 0 multi-line empty `catch {}` blocks.
- 77 `fetch(` calls in 61 files.
- 82 of 112 route files have no `try` or `.catch`.

The 182 catches, by script plus a hand read:
- About 105 are justified fallbacks, such as `JSON.parse` or `sessionStorage`.
- About 58 surface the error to the user.
- About 19 swallow a real failure silently.

Silent swallows (no log, no state):
- `src/lib/documents/poll.ts:111` and `src/lib/documents/poll.ts:118` (`/* ignore */` on DB writes)
- `src/lib/documents/poll.ts:134` and `src/lib/documents/poll.ts:139` (the whole documents poll and autofill)
- `src/lib/documents/autofill.ts:117`
- `src/lib/integrations/google/calendar.ts:178` (every non-410 per-calendar sync error)
- `src/lib/integrations/ics-source.ts:97`
- `src/lib/integrations/run.ts:88`
- `src/lib/integrations/accounts.ts:22`: the Google token revoke fails silently. Its `fetch` at `src/lib/integrations/accounts.ts:16` never checks `res.ok`, so the token can stay valid upstream.

Fetch without a `res.ok` check:
- `src/components/assistant/assistant-launcher.tsx:50`: a JSON error body is read as data.
- `src/components/calendar/calendar-actions.tsx:133`
- The other 75 calls check status or go through a checked wrapper, such as `src/lib/ops/hub.ts:47`.

Raw `e.message` returned to the client in a 400:
- `src/app/api/integrations/ics/route.ts:19`: the message can include SSRF-filter text ("Refusing private address") and upstream `HttpError` text.
- `src/app/api/integrations/canvas/route.ts:23`
- `src/app/api/integrations/academic/route.ts:68`
- `src/app/api/priorities/route.ts:27`
- `src/app/api/planner/profile/route.ts:22`
- Good contrast: `src/lib/ops/hub.ts:122` sends the hub's detail only to the server log.

### Security

Route auth, all 112 `route.ts` files:
- 85 call `requireApiUser` (`src/lib/auth/session.ts:127`).
- 6 call `getCurrentUser`. Examples: `src/app/api/wizard/route.ts:9` and `src/app/api/runs/route.ts:8`.
- The console routes go through `consoleAuth` (`src/lib/ops/console.ts:64`): Origin check, then session, then lane.
- 4 attachment routes go through `machineCaller` (`src/lib/ops/job-attachments.ts:19`): a Cloudflare Access service token or a session.
- `src/app/api/ops/replan/route.ts:37` uses HMAC with `timingSafeEqual` and a 16 KB cap (`src/app/api/ops/replan/route.ts:11`).
- The OAuth callbacks check a state cookie with `timingSafeEqual` plus PKCE.
- Public by design: `src/app/api/health/route.ts:7` and the login start.
- Result: 0 routes are callable without a session or token.

CSRF:
- 78 route files export a mutating method. Each one uses `originOk` (`src/lib/auth/origin.ts:4`), `consoleAuth`, a stricter inline Origin check (`src/app/api/runs/route.ts:7`) or the HMAC.
- Result: 0 files lack one.

Input validation (no zod):
- 48 of 76 POST/PUT/PATCH files use `readBody` (`src/lib/auth/origin.ts:12`), which returns `Record<string, unknown>`.
- The casts at `src/app/api/priorities/route.ts:23` and `src/app/api/priorities/[id]/route.ts:18` skip the route-level `typeof` check, but `check()` at `src/lib/memory/priorities.ts:7` validates the values afterwards. This is a pattern note, not a hole.

Secrets:
- `NEXT_PUBLIC_` names: 0.
- `"use client"` files that read `process.env`: 0.
- No `console.*` call logs a body or token.
- Session tokens are 32 random bytes, stored hashed.
- The cookie `secure` flag follows `APP_URL`'s protocol (`src/proxy.ts:38`).

Uploads:
- Size is capped at 5 MB on both Content-Length and the stream.
- Files are stored under 32-hex ids, so there is no path traversal (`src/lib/attachments/store.ts:31`).
- Downloads are sent as `nosniff` attachments.

Finding (medium, defence in depth): the Access gate is applied unevenly.
- `src/proxy.ts:69` excludes `api/` from the catch-all matcher, so `/api/ops/*`, `/api/auth/*`, `/api/attachments` and other APIs that are not listed get no proxy Access check.
- `requireApiUser` (`src/lib/auth/session.ts:127-131`) consults Access only when there is no valid session.
- So a stolen session cookie passes `/api/ops/*` without a Cloudflare Access JWT, while `/api/todos` (listed at `src/proxy.ts:59`) would require one.

### Type safety

| Pattern | Count (src) | Examples |
|---|---|---|
| `: any` / `as any` | 0 / 0 | The 2 `: any` grep hits are comments (`src/app/(app)/calendar/first-plan.ts:19`). |
| `@ts-ignore` / `@ts-expect-error` | 0 | |
| `as unknown as` | 14 in 13 files | 5 are `globalThis` singletons (`src/lib/ops/chat.ts:55`, `src/lib/ops/plan.ts:37`, `src/lib/ops/hub-admin.ts:18`). See also `src/components/goals/suggestions.tsx:69`, `src/lib/ops/timer-agents.ts:24` and `src/app/(app)/memory/profile-editor.tsx:48`. |
| `eslint-disable` | 16 | 11 are `no-unused-vars` for an unused `_req` in route handlers (`src/app/api/ops/chat/route.ts:12`, `src/app/api/ops/jobs/route.ts:7`). The 4 with no reason are `src/components/calendar/calendar-shell.tsx:58`, `src/components/calendar/time-grid.tsx:98`, `src/components/wizard/setup-wizard.tsx:65` and `src/lib/memory/index.ts:53`. |
| `as X` casts | 329 in 187 files | Mostly SQLite row typing, e.g. `src/lib/auth/session.ts:89`. |

The 11 `_req` suppressions are not needed: a Next route handler may omit the parameter.

### Size

The 15 biggest non-test files, in lines:

| Lines | File |
|---|---|
| 627 | `src/lib/planner/place/place.ts` |
| 441 | `src/lib/integrations/ics.ts` |
| 420 | `src/lib/planner/index.ts` |
| 385 | `src/lib/attachments/store.ts` |
| 368 | `src/lib/ops/work-mode-stats.ts` |
| 367 | `src/components/work-mode/hub-admin-auditors.tsx` |
| 363 | `src/components/work-mode/usage-panels.tsx` |
| 358 | `src/components/documents/review-panel.tsx` |
| 354 | `src/components/work-mode/timer-agent-section.tsx` |
| 342 | `src/components/assistant/assistant-chat.tsx` |
| 342 | `src/app/(app)/priorities/priorities-manager.tsx` |
| 337 | `src/lib/planner/inputs.ts` |
| 331 | `src/components/calendar/time-grid.tsx` |
| 322 | `src/lib/documents/sheet.ts` |
| 316 | `src/components/work-mode/project-pane.tsx` |

The 10 longest functions (TypeScript AST, lines):

| Lines | Function |
|---|---|
| 277 | `src/components/calendar/time-grid.tsx:55` `TimeGrid` |
| 249 | `src/components/documents/review-panel.tsx:110` `ReviewPanel` |
| 242 | `src/components/assistant/assistant-chat.tsx:101` `AssistantChat` |
| 231 | `src/lib/planner/inputs.ts:107` `buildPlanFrame` |
| 219 | `src/components/work-mode/timer-agent-section.tsx:136` `TimerAgentSection` |
| 187 | `src/components/wizard/setup-wizard.tsx:29` `SetupWizard` |
| 186 | `src/components/goals/goal-form-dialog.tsx:56` `GoalForm` |
| 184 | `src/components/calendar/editable-block.tsx:29` `EditableBlock` |
| 183 | `src/app/(app)/memory/profile-editor.tsx:47` `ProfileEditor` |
| 176 | `src/components/assistant/assistant-launcher.tsx:22` `AssistantLauncher` |

Only 3 files exceed 400 lines. The size risk is long single components, not big files. `buildPlanFrame` is the one non-UI function in the list.

## Top 10 fixes

Ranked by value per cost.

### Fix 1: Apply the Cloudflare Access check to every API, not only the proxy-matched ones
Value: H · Cost: S · Evidence: `src/proxy.ts:69`, `src/lib/auth/session.ts:127`, `src/proxy.ts:59`

```text
Job prompt
Title: Access gate on every API route, also with a valid session
Repo: milosanokklis-debug/personal-planner
What: requireApiUser (src/lib/auth/session.ts:127) checks Cloudflare Access only when there is no session, and src/proxy.ts:69 excludes api/ from the Access matcher. So /api/ops/*, /api/auth/*, /api/attachments accept a session cookie with no Access JWT, while /api/todos (proxy-matched) needs one. Make requireApiUser (and getCurrentUser callers in src/app/api/wizard/*, src/app/api/runs) refuse when accessApplies() and accessRefusal(headers) refuses, before returning the user. Keep local mode and the service-token caller (src/lib/ops/job-attachments.ts) and /api/ops/replan (HMAC, ACCESS_EXEMPT) working.
Files: src/lib/auth/session.ts, possibly src/proxy.ts; tests in tests/core/.
Test: a vitest that, with Access configured, calls a /api/ops route handler with a valid session cookie and no Cf-Access-Jwt-Assertion and expects 403; with a valid JWT expects 200; local mode unchanged. npm run lint && npm run typecheck && npm test.
```

### Fix 2: Log the silently swallowed failures in the sync paths
Value: H · Cost: S · Evidence: `src/lib/documents/poll.ts:111`, `src/lib/documents/poll.ts:134`, `src/lib/integrations/google/calendar.ts:178`, `src/lib/integrations/run.ts:88`, `src/lib/integrations/ics-source.ts:97`

```text
Job prompt
Title: Stop swallowing sync and documents-poll errors silently
Repo: milosanokklis-debug/personal-planner
What: These catch blocks drop real failures with no log or status: src/lib/documents/poll.ts:111,118,134,139; src/lib/documents/autofill.ts:117; src/lib/integrations/google/calendar.ts:178; src/lib/integrations/ics-source.ts:97; src/lib/integrations/run.ts:88. Keep the "never break the sync" behaviour but log each with console.error naming the step, user id and error message (no tokens), and where a status row exists record the failure in it.
Files: the files above.
Test: for poll.ts and calendar.ts, a vitest that makes the inner call throw and asserts the run still finishes and console.error was called with the step name. npm run lint && npm run typecheck && npm test.
```

### Fix 3: Check the Google token revoke result
Value: H · Cost: S · Evidence: `src/lib/integrations/accounts.ts:16`, `src/lib/integrations/accounts.ts:22`

```text
Job prompt
Title: Disconnecting a Google account must report a failed token revoke
Repo: milosanokklis-debug/personal-planner
What: removeAccount calls https://oauth2.googleapis.com/revoke (src/lib/integrations/accounts.ts:16) without checking res.ok and swallows every error (:22, "best effort"), so the refresh token can stay valid at Google with no trace. Check res.ok; on failure log the status (never the token) and return a flag the disconnect route surfaces ("revoke failed, remove access at myaccount.google.com/permissions").
Files: src/lib/integrations/accounts.ts, the route that calls it under src/app/api/integrations/.
Test: vitest with a fetch stub answering 400: the account row is still deleted, the result says revoke failed, the log line holds no token. npm run lint && npm run typecheck && npm test.
```

### Fix 4: Stop returning raw error messages from integration routes
Value: M · Cost: S · Evidence: `src/app/api/integrations/ics/route.ts:19`, `src/app/api/integrations/canvas/route.ts:23`, `src/app/api/integrations/academic/route.ts:68`, `src/app/api/planner/profile/route.ts:22`

```text
Job prompt
Title: Map integration errors to fixed client messages
Repo: milosanokklis-debug/personal-planner
What: These routes return e.message in a 400: src/app/api/integrations/ics/route.ts:19, canvas/route.ts:23, academic/route.ts:68, src/app/api/priorities/route.ts:27, src/app/api/priorities/[id]/route.ts:23, src/app/api/planner/profile/route.ts:22. For ics/canvas the message comes from src/lib/integrations/http.ts and can include SSRF-filter and upstream HttpError text. Return a fixed message per known error class (invalid URL, unreachable, refused address) and log the detail server-side, like src/lib/ops/hub.ts:122 does.
Files: the routes above, src/lib/integrations/http.ts (error classes only).
Test: vitest posting a private-address ICS URL expects a 400 whose body does not contain "Refusing private address" or the URL. npm run lint && npm run typecheck && npm test.
```

### Fix 5: Delete dead code and the unused qrcode dependency
Value: M · Cost: S · Evidence: `src/components/home/door-card.tsx:3`, `src/lib/memory/index.ts:54`, `src/lib/triage/answer.ts:15`, `package.json:27`

```text
Job prompt
Title: Remove dead code found by knip
Repo: milosanokklis-debug/personal-planner
What: Delete src/components/home/door-card.tsx (0 references); delete proposeMemories (src/lib/memory/index.ts:54, no src caller) and the tests that only test the no-op (tests/memory/no-new-memories.test.ts:48, tests/planner/memory.test.ts:87; adjust tests/judgment/step8-ui.test.tsx:59 to insert rows directly); drop the unused opts parameter at src/lib/triage/answer.ts:15 and its eslint-disable; remove qrcode and @types/qrcode from package.json; un-export the same-file-only exports knip lists in src/lib/ops (tick.ts:43, activity.ts:24, threads.ts:63). Run npx knip before and after and put both counts in the PR.
Files: the files above, package.json, package-lock.json.
Test: npm run lint && npm run typecheck && npm test; knip unused-file count in src drops to 1 (question-stack, test-only).
```

### Fix 6: Drop the 11 needless eslint-disables on route handlers
Value: M · Cost: S · Evidence: `src/app/api/ops/chat/route.ts:12`, `src/app/api/ops/jobs/route.ts:7`, `src/components/calendar/calendar-shell.tsx:58`, `src/components/calendar/time-grid.tsx:98`

```text
Job prompt
Title: Remove unused-parameter lint suppressions and reason the rest
Repo: milosanokklis-debug/personal-planner
What: 11 route files (rg -n 'eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature' src/app/api) suppress no-unused-vars for an unused _req; remove the parameter and the comment instead (a Next handler may take no arguments). The 3 react-hooks suppressions without a reason (src/components/calendar/calendar-shell.tsx:58, src/components/calendar/time-grid.tsx:98, src/components/wizard/setup-wizard.tsx:65) either get fixed or get the rule and reason on the same line.
Files: the 11 route files, the 3 components.
Test: npm run lint && npm run typecheck && npm test; rg -c eslint-disable src totals at most 3.
```

### Fix 7: Fix the two client fetches that skip res.ok
Value: M · Cost: S · Evidence: `src/components/assistant/assistant-launcher.tsx:50`, `src/components/calendar/calendar-actions.tsx:133`

```text
Job prompt
Title: Check res.ok in the assistant launcher and calendar run lookup
Repo: milosanokklis-debug/personal-planner
What: src/components/assistant/assistant-launcher.tsx:50 and src/components/calendar/calendar-actions.tsx:133 call r.json() without checking r.ok, so a JSON error body (401/500) is read as data. Treat !r.ok as the failure state each component already has (setFailed / no skipped notice).
Files: the two components.
Test: React Testing Library tests stubbing fetch with a 500 JSON body: the launcher shows its failure state; the calendar action shows no "Planning is already running" notice. npm run lint && npm run typecheck && npm test.
```

### Fix 8: Test the attachment and session auth helpers directly
Value: H · Cost: M · Evidence: `src/lib/ops/job-attachments.ts:19`, `src/lib/auth/session.ts:127`

```text
Job prompt
Title: Direct tests for machineCaller, session-list and local auth
Repo: milosanokklis-debug/personal-planner
What: 39 of 173 src/lib files are imported by no test. The auth ones matter most: src/lib/ops/job-attachments.ts (machineCaller at :19: Access service token, client allowlist ACCESS_SERVICE_CLIENT_IDS, lane binding, session fallback), src/lib/auth/session-list.ts, src/lib/auth/local.ts. Add vitest files that call them with: no credentials (401), a service token for a client not on the allowlist (403), a token bound to another lane (403), a valid token (ok), a session only (ok). No code changes unless a test finds a bug.
Files: tests/core/job-attachments-auth.test.ts (new), tests/core/session-list.test.ts (new).
Test: npm run lint && npm run typecheck && npm test.
```

### Fix 9: One client fetch-JSON helper and one safeEq
Value: M · Cost: M · Evidence: `src/components/work-mode/bits.tsx:88`, `src/components/work-mode/timer-agent-section.tsx:114`, `src/components/work-mode/hub-admin-auditors.tsx:33`, `src/app/api/auth/google/callback/route.ts:10`

```text
Job prompt
Title: Merge duplicate fetch-JSON wrappers and safeEq copies
Repo: milosanokklis-debug/personal-planner
What: Three client wrappers do fetch + JSON body + res.json().catch(() => ({})) + ok-or-error: postJson (src/components/work-mode/bits.tsx:88), send (src/components/work-mode/timer-agent-section.tsx:114), write (src/components/work-mode/hub-admin-auditors.tsx:33). Give postJson a method parameter and move the other two onto it. Move the three safeEq copies (src/app/api/auth/google/callback/route.ts:10, src/app/api/integrations/google/callback/route.ts:12, src/app/api/documents/google/callback/route.ts:17) into one export in src/lib/auth/ and import it. Delete the old copies in the same change.
Files: the files above.
Test: existing tests/work-mode and OAuth callback tests stay green; add one test for postJson with method PUT and a non-2xx answer. npm run lint && npm run typecheck && npm test.
```

### Fix 10: Split TimeGrid and the two other 240+ line components
Value: M · Cost: L · Evidence: `src/components/calendar/time-grid.tsx:55`, `src/components/documents/review-panel.tsx:110`, `src/components/assistant/assistant-chat.tsx:101`

```text
Job prompt
Title: Split the three longest components by job
Repo: milosanokklis-debug/personal-planner
What: TimeGrid (src/components/calendar/time-grid.tsx:55, 277 lines), ReviewPanel (src/components/documents/review-panel.tsx:110, 249) and AssistantChat (src/components/assistant/assistant-chat.tsx:101, 242) each mix data/effects, drag or edit state and rendering. Pull each one's state and effects into a hook in the same folder and its repeated row/cell markup into a child component, split by job not by line count. While in time-grid.tsx, remove the exhaustive-deps suppression at :98 by fixing the dependency list. No visual or behaviour change.
Files: the three components plus new sibling files.
Test: the existing calendar, documents and assistant tests and the e2e specs pass unchanged; no function in the three files exceeds 150 lines (measure with a TS AST count). npm run lint && npm run typecheck && npm test && npm run e2e.
```
