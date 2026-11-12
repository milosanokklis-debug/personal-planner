# Run: goals — goals pages, to-do, streaks

Brief: docs/handoff/goals.md (canonical: issue #5). Branch: sup-goals. Mode: pr. Core is merged (PR #6); this branch has merged origin/main.
Pre-flight: Basic Memory ok; agent spawn probe ok (coder, reviewer); origin + gh auth ok.

## Decided (applies to every step)
- Stack and contracts are in docs/architecture.md (read it): Next 16 App Router, better-sqlite3 via `getDb()` from `@/lib/db`, no ORM, TEXT uuid ids, ISO UTC timestamps, every query filters `user_id`, quote `"start"`, `"end"`, `"current"`.
- Tables already exist in `core-0001-init.sql`: `goals`, `todos`, `streaks`, `planned_sessions`. Never edit that file. New schema only in `src/lib/db/migrations/goals-*.sql`. Do not depend on other parts' migrations.
- API routes: state-changing handlers call `originOk(req)` (403) then `requireApiUser()` (401) per docs/architecture.md section 5. Never trust a client user id. Validate every body server-side (lengths, enums, ranges) and return 400 `{error}` with a message.
- Auth for pages: `requireUser()`. Pages are server components that load via lib functions and pass data to client components; mutations go through the API routes with `fetch` then `router.refresh()`.
- Goal input shape (what the planner reads; document it in a comment block at the top of `src/lib/goals/schema.ts`):
  - `kind` one of `personal necessity job work homework gym other`. Tabs map: Goals = personal, homework, gym, other; Necessities = necessity; Jobs = job; Work = work.
  - `title` 1-120 chars; `notes` ≤1000; `duration_min` int 5-720 or null; `priority` int 0-3 (3 highest); `active` 0/1; `deadline` `YYYY-MM-DD` or null.
  - `frequency` text, one of `daily`, `weekly`, `once`, or `<n>x/week` with n 1-14 (e.g. `3x/week`); null means unspecified. `parseFrequency()` returns `{perWeek:number}|{once:true}|null`.
  - `preferred_times` JSON text `{"days":[0-6 Mon..Sun], "windows":[{"from":"HH:MM","to":"HH:MM"}]}` (both keys optional), ET wall-clock.
  - `constraints` JSON text: array of hard boundaries `{"type":"not_before"|"not_after","time":"HH:MM","days"?:[0-6]}` (e.g. no gym before 07:00) or `{"type":"shift","days":[0-6],"from":"HH:MM","to":"HH:MM"}` (work shift times, busy window). Also store free-text in `notes`.
  - The lib exposes `listGoals(db,userId,{tab?})`, `getGoal`, `createGoal`, `updateGoal`, `deleteGoal`, `parseGoalRow(row)` (decoded JSON). Invalid JSON in the DB parses to null, never throws.
- Day buckets: ET days via `todayET` and `etDay(iso)` helpers. Reuse/export from `src/components/calendar/layout.ts` is not allowed (core owns it): import `todayET` from it, and write `etDay(iso)` in `src/lib/todos/day.ts` using `Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York"})`.
- Streak rules (pure, in `src/lib/streaks/logic.ts`, no DB, no clock reads: `today` is a parameter):
  - Input: set of `YYYY-MM-DD` ET days with ≥1 completed to-do, and `today`.
  - A day counts when ≥1 to-do was completed that ET day. Current streak = run of consecutive counted days ending today, or ending yesterday if today has no completion yet (not broken until the day ends).
  - Freeze: weeks are Monday-start ET. One freeze per week auto-applies: a single missed day inside a week with no freeze used is bridged (counts as kept but adds 0 to the count). Two consecutive missed days, or a second miss in the same week, breaks the streak. Result lists `frozenDays`.
  - Output `{current, best, lastDay, freezeUsedWeek, frozenDays, milestone}` where milestone is the highest of 3, 7, 30 reached by `current` (or null). `freezeUsedWeek` = Monday date of the most recent week whose freeze was used, or null.
  - Streak rows are recomputed from `todos.done_at` (full history for that user, or per goal), not incremented, so unchecking works. Per user: row with `goal_id IS NULL`; per goal: row with that `goal_id`. Migration `goals-0001-streak-unique.sql` adds a unique index on `(user_id, COALESCE(goal_id,''))`.
- To-do rules: a to-do belongs to a planned session (`session_id`) or is a loose item (null). Today = ET day. Today view groups by planned session whose ET start day is today (ordered by start), then "Unscheduled" for loose items with `due` today or null `due` and not done. Carry-over: unfinished (not done) to-dos from a previous ET day with no newer copy are listed under Today as "Carried over" and shown with a badge; implemented at read time via `carryOver(db,userId,today)` which inserts a copy once with `carried_from = old id`, `session_id` null, `due` today, and leaves the original (idempotent: skip when a copy with that `carried_from` exists). Never copy items whose goal is inactive.
- Expandable task cards (controller request, core added the columns): priority to-dos (priority ≥ 2 or with explainer/link) render as cards that expand to show the `explainer` (≤500 chars, from planner) and an "Open task" link (`link_url`, http/https only, `target="_blank" rel="noopener noreferrer"`). Render `explainer` as text, never HTML.
- UI: reuse core's Northlane tokens and `src/components/ui/*` and `PageHeader`; no hard-coded hex (the flame SVG uses `currentColor`/token classes plus `fill` via Tailwind tokens). Desktop first; every page must also be usable at 390x844. Check with the Playwright MCP, screenshots to `docs/screenshots/goals/<page>-desktop.png` and `-phone.png`. Dark theme only. Honour `prefers-reduced-motion` for the celebration animation.
- Tests: vitest under `tests/goals/*.test.ts`. DB tests use `openDb(":memory:")` + `migrate()`. API tests mock `@/lib/auth/session` like tests/core does (see tests/core/auth.test.ts for the mocking pattern). No live Google.
- `scripts/verify.sh` in this repo has no `--only`; per-step check = targeted `npx vitest run tests/goals/<file>` + `npm run typecheck` + `npm run lint` (and `npm run build` for any step touching pages/routes, lesson from core). Full `scripts/verify.sh` at batch merges and Finish.
- No new dependencies (lockfile untouched).

## Limits (from the brief)
- Stay inside Owns: src/lib/goals/**, src/lib/todos/**, src/lib/streaks/**, src/app/(app)/goals/**, src/app/(app)/todo/**, src/app/api/goals/**, src/app/api/todos/**, src/components/streak/**, migrations prefixed goals-*. Plus (logged under Decisions): tests/goals/**, components for goals/todo pages under src/components/goals/** and src/components/todo/**, docs/screenshots/goals/**.
- Do not edit core files (db, auth, shell, calendar, ui, architecture.md, package.json). A need there is a needs-decision for the supervisor.
- Never commit secrets; never read `.env*`. No force-push, no push to main, no skipped gates.

## Steps

### 1. Goals data layer, validation and API
Goal: goal CRUD in lib with the validation and JSON shapes in Decided, plus `/api/goals` routes.
Files: src/lib/goals/schema.ts, src/lib/goals/index.ts, src/app/api/goals/route.ts, src/app/api/goals/[id]/route.ts, tests/goals/goals.test.ts
Accept:
- AC-1.1 Given a signed-in user, when POST /api/goals with `{kind:"gym",title:"Gym",duration_min:60,frequency:"3x/week",preferred_times:{...},constraints:[{type:"not_before",time:"07:00"}]}`, then 201 and a `goals` row for that user exists with those values stored as the documented text/JSON shape.
- AC-1.2 Given invalid input (unknown kind, empty title, frequency `0x/week`, duration 0, bad deadline, malformed constraint), when POST or PATCH, then 400 and no row changed.
- AC-1.3 Given two users, when one lists, patches or deletes the other's goal id, then 404 and the other row is untouched; unauthenticated gives 401; a request with a wrong Origin gives 403.
- AC-1.4 Given GET /api/goals?tab=Necessities, then only `kind='necessity'` goals of the user return, with `preferred_times` and `constraints` decoded.
Tests: tests/goals/goals.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/goals/goals.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/goals/**, src/app/api/goals/**, tests/goals/goals.test.ts
Status: done (58a2349, verifier PASS; parseFrequency: daily={perWeek:7}, weekly={perWeek:1})

### 2. Streak logic (pure) and persistence
Goal: pure streak function per Decided with ET day boundaries, plus `recomputeStreaks(db,userId,today)` writing `streaks` rows and a unique-index migration.
Files: src/lib/streaks/logic.ts, src/lib/streaks/index.ts, src/lib/db/migrations/goals-0001-streak-unique.sql, tests/goals/streaks.test.ts
Accept:
- AC-2.1 Given completed days 1..3 consecutive ending today, then current=3, milestone=3; 7 days gives milestone 7; 30 gives 30; 2 gives null.
- AC-2.2 Given today with no completion but yesterday done, then current is unchanged (not broken); given the last done day two days ago with no freeze available, then current=0.
- AC-2.3 Given one missed day inside a Monday-start week with no freeze used, then the streak continues and that day is in `frozenDays` and `freezeUsedWeek` = that week's Monday; given a second missed day in the same week, or two consecutive misses, then the streak resets.
- AC-2.4 Given a to-do completed at 2026-03-09T03:30:00Z (ET evening of 2026-03-08) and another at 2026-03-09T05:30:00Z, then they count as ET days 03-08 and 03-09 respectively, correct across both DST changes (2026-03-08 spring forward, 2026-11-01 fall back); a completion at 00:30 ET counts for that day, not the previous.
- AC-2.5 Given `todos` rows done across goals, when `recomputeStreaks` runs, then a user row (goal_id NULL) and one row per goal exist, `best` never decreases, running it twice gives identical rows, and unchecking (done_at NULL) lowers `current`.
Tests: tests/goals/streaks.test.ts
TDD: required
Verifier: independent (migration)
Verify: npx vitest run tests/goals/streaks.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/streaks/**, src/lib/db/migrations/goals-0001-streak-unique.sql, tests/goals/streaks.test.ts
Status: done (c6c40b1 after one fix round, verifier PASS; etDay exported from src/lib/streaks/logic.ts)

### 3. To-do data layer and API
Goal: today view data, check/uncheck, quick-add, carry-over, update streaks on change.
Files: src/lib/todos/day.ts, src/lib/todos/index.ts, src/app/api/todos/route.ts, src/app/api/todos/[id]/route.ts, tests/goals/todos.test.ts
Accept:
- AC-3.1 Given sessions and to-dos today (ET) and yesterday, when `getTodayView(db,userId,now)` runs, then to-dos are grouped by today's sessions ordered by start, loose items are under "Unscheduled", and other users' rows never appear.
- AC-3.2 Given PATCH /api/todos/:id `{done:true}`, then `done_at` is set (ISO UTC), streak rows are recomputed in the same request, and `{done:false}` clears `done_at` and lowers the streak; response includes the new user streak.
- AC-3.3 Given POST /api/todos `{title}` (1-200 chars, optional `goal_id` and `session_id` that must belong to the user, optional `priority` 0-3), then a to-do is created for the user; foreign ids give 400/404.
- AC-3.4 Given an unfinished to-do from a past ET day, when the today view loads twice, then exactly one carried copy exists with `carried_from` = the original id, due today; done items and inactive-goal items are not carried.
- AC-3.5 Given 401/403 rules as in Decided, then same behaviour as goals routes; `link_url` is only accepted as http/https; `explainer` over 500 chars gives 400.
Tests: tests/goals/todos.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/goals/todos.test.ts && npm run typecheck && npm run lint
Deps: 1, 2
Owns: src/lib/todos/**, src/app/api/todos/**, tests/goals/todos.test.ts
Status: done (48ab1aa after one fix round, verifier PASS; getTodayView hides done Unscheduled items but keeps done items in session and Carried over groups)

### 4. Goals pages UI
Goal: replace the Goals placeholder: tabs Goals/Necessities/Jobs/Work, list of goal cards, add/edit dialog form (kind, title, duration, frequency picker, preferred days/time windows, deadline, priority, hard boundaries builder, notes, active toggle), delete with confirm, empty states.
Files: src/app/(app)/goals/page.tsx, src/components/goals/**, tests/goals/goals-ui.test.tsx
Accept:
- AC-4.1 Given the Goals page, then four tabs show only their kinds' goals and an empty state with an "Add" button when none.
- AC-4.2 Given the add dialog, when the form is submitted with valid values, then it POSTs the documented JSON shape to /api/goals and the list refreshes; invalid values show inline errors and do not POST.
- AC-4.3 Given a boundary "no gym before 07:00" entered via the builder, then the request body has `constraints:[{type:"not_before",time:"07:00","days"?...}]`.
- AC-4.4 Given a 390x844 viewport, then no horizontal scroll, the dialog is usable and tap targets are ≥40px; screenshots saved.
Tests: tests/goals/goals-ui.test.tsx (form-to-payload pure function and render smoke)
TDD: exempt (visual UI; payload builder gets a unit test)
Verifier: standard
Verify: npx vitest run tests/goals && npm run typecheck && npm run lint && npm run build
Deps: 1
Owns: src/app/(app)/goals/**, src/components/goals/**, tests/goals/goals-ui.test.tsx
Status: done (c804aa3, branch goals-step4b; auditor blockers fixed)

### 5. To-do page and streak UI
Goal: replace the To-do placeholder: today view grouped by session, check-off with optimistic update, quick-add, carried-over badge, expandable task cards, and the streak widget (custom flame SVG with count, milestone badges 3/7/30, freeze indicator, per-goal streak chips, celebration animation on increment).
Files: src/app/(app)/todo/page.tsx, src/components/todo/**, src/components/streak/**, tests/goals/todo-ui.test.tsx
Accept:
- AC-5.1 Given the To-do page, then to-dos are grouped under session headers (title, ET time range) with an Unscheduled group and a Carried over badge; checking one calls PATCH and updates the count without a full reload.
- AC-5.2 Given a to-do whose check raises the user's streak, then the flame plays a short pop/glow animation once and the count updates; with `prefers-reduced-motion` no motion, only the count change.
- AC-5.3 Given streak 3/7/30, then the matching badge is shown; a freeze applied this week shows a small "freeze used" indicator; the flame is an inline custom SVG (no icon library flame), with an accessible label "N day streak".
- AC-5.4 Given a priority to-do with explainer and link, then its card expands/collapses by button (aria-expanded), shows the explainer as text and an "Open task" link that opens in a new tab with `rel="noopener noreferrer"`.
- AC-5.5 Given quick-add, when a title is submitted, then it POSTs and appears; empty titles are rejected inline.
- AC-5.6 Given 390x844, then no horizontal scroll; screenshots saved.
Tests: tests/goals/todo-ui.test.tsx (render smoke, milestone badge selection, aria-expanded toggle)
TDD: exempt (visual UI; pure helpers get unit tests)
Verifier: standard
Verify: npx vitest run tests/goals && npm run typecheck && npm run lint && npm run build
Deps: 3
Owns: src/app/(app)/todo/**, src/components/todo/**, src/components/streak/**, tests/goals/todo-ui.test.tsx
Status: done (1d622a0, merged at 2b6b914; reviewer + auditor ran, no blockers)

### 6. End-to-end check and polish
Goal: prove "goals entered through the UI appear in the DB in the shape the planner reads; to-dos check off and update streaks across days/timezone". Run the app against a temp DB, sign in via a test session row, add goals through the UI, check off to-dos on two ET days, confirm DB rows and streaks, fix defects, take desktop and phone screenshots.
Files: tests/goals/e2e-flow.test.ts, docs/screenshots/goals/**, any file in Owns for fixes
Accept:
- AC-6.1 Given a test that drives the route handlers with a mocked session over an in-memory DB, when a goal is created, a session and to-dos exist, and they are checked on consecutive ET days (including across a DST change), then `goals` rows match the documented shape and `streaks` rows have the expected current/best/freeze values.
- AC-6.2 Given the running app (`npm run build` + start with temp DATABASE_PATH, DISABLE_SCHEDULER=1), then /goals and /todo render at desktop and 390x844 with no console errors and no horizontal scroll; screenshots for both exist under docs/screenshots/goals/.
- AC-6.3 `scripts/verify.sh` and `npm run build` pass.
Tests: tests/goals/e2e-flow.test.ts
TDD: exempt (integration check and polish)
Verifier: independent
Verify: scripts/verify.sh && npm run build
Deps: 4, 5
Owns: tests/goals/e2e-flow.test.ts, docs/screenshots/goals/**, src/lib/goals/**, src/lib/todos/**, src/lib/streaks/**, src/app/(app)/goals/**, src/app/(app)/todo/**, src/app/api/goals/**, src/app/api/todos/**, src/components/goals/**, src/components/todo/**, src/components/streak/**
Status: done (cdda2b3; merged; whole-branch verifier PASS at 6d2f874)

## Batches
1: steps 1, 2 (disjoint Owns, parallel, worktrees). 2: steps 3, 4 (parallel). 3: step 5. 4: step 6.

## Handoff
Usage limit reached. Next: merge branch goals-step5 (1d622a0) into sup-goals (`--no-ff`, run scripts/verify.sh + npm run build), then step 6 (e2e test, screenshots check, polish), then Finish (reviewer, simplicity-reviewer, verifier, `gh pr ready` on draft PR #8, CI, merge). Step 4 note: controller inbox said reuse WIP worktree; step 4 was instead completed on goals-step4b from c89ba0d and merged. Open items from step 5: mobile nav button 36px (core shell, not ours), text-subtle contrast 4.48:1 in src/components/goals, client keeps group state after first toggle. Leftover branches for owner: worktree-agent-a446c6956fa7d0276, worktree-agent-a86a30e40790f3270, goals-step2-fix, goals-step3-fix, goals-step4, goals-step4b, goals-step5, worktree-agent-add0b7a865e049142, worktree-agent-a7befeb7b49312427.
Pickup line: /kit-core:supervise goals

## Decisions
- Finish: reviewer + simplicity-reviewer ran, no blockers; whole-branch VERDICT PASS at 6d2f874 (src/lib/todos/day.ts was deleted as dead code; etDay lives in src/lib/streaks/logic.ts). Step 4 WIP worktree goals-step4 superseded by goals-step4b.
- Batch 1 merged at 6da3365 (verify.sh + build green). Leftover branches/worktrees for the owner to delete (guard blocks it): worktree-agent-a446c6956fa7d0276, worktree-agent-a86a30e40790f3270, goals-step2-fix.
- inbox 06:36Z: session accept/reject/move call planner's /api/planner/sessions/[id]. That route and its signature are not in this branch, so step 5 renders session headers without those actions and exposes an optional `actions` slot; wiring is left to planner/controller. No edits to Dockerfile, env example or architecture doc.
- Step 3 must import `etDay` from `@/lib/streaks/logic` (no second copy); `src/lib/todos/day.ts` re-exports it.
- Sonnet supervisor; no questions needed for the controller: all open points settled above from the brief, code and defaults (frequency/constraint text shapes, recompute-not-increment streaks, carry-over at read time, Monday-start freeze weeks).
- Extra owned paths beyond the brief: tests/goals/**, src/components/goals/**, src/components/todo/**, docs/screenshots/goals/** (same pattern core used).
- scripts/verify.sh has no --only/--list here; per-step checks use targeted vitest, typecheck, lint and build.
- no get_usage tool available; continuing.
