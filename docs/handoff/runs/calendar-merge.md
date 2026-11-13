# Run: calendar-merge — editable calendar, algorithmic merge, goals-only onboarding

> Step 2 PASSED independent verification at cc9a6ad; run continues at step 3. History: step 2 verifier FAIL a third time (6f36bb0). Open: (a) src/lib/triage/index.ts:122 fallbackClassify runs series inheritance before the confident fallback checks, so a cancelled/declined instance of an answered series becomes `essential` — fix: compute fallback class first, inherit only when `assumed`; test a cancelled instance stays `noise`. (b) tests/calendar-merge/no-questions.test.ts:274 no test that an unhelpful pre-deadline drop is undone and the loop continues. Defects 1,2,3,5 closed; `noteOverflow(…, replan)` judged correct.

Brief: docs/handoff/calendar-merge.md (issue #45). Branch: sup-calendar-merge. Mode: local. Base: c9c600e.
Baseline: `scripts/verify.sh` green at base (172 files, 1883 tests).

## Decided
- Owner decisions are in the brief and Basic Memory note "Calendar-merge redesign decisions". They are not repeated here; every step's CONTEXT quotes the ones it needs.
- **Questions.** No code path creates a user-facing question. `createQuestion` (src/lib/triage/questions.ts) gets no callers in src. Covered paths: `openOverflowQuestions` and reviewer questions (src/lib/planner/index.ts), triage `confirm()` and extractor questions (src/lib/triage/index.ts). Questions the extractor or reviewer return are dropped in owned code. The triage class `ask` is no longer produced: a doubtful essential event becomes `essential` with a note ("Assumed fixed: low confidence"). A migration closes open questions (status answered/dismissed, whichever the schema allows) and turns `ask` triage rows into `essential`.
- **Notes.** New table `plan_notes(id, user_id, ref TEXT, note TEXT, created_at, updated_at)`, unique on (user_id, ref). `ref` is stable across replans: `event:<event id>` for an imported event, `goal:<id>`, `todo:<id>` or `conflict:<key>` for planner decisions. Never keyed by planned_sessions.id (apply.ts deletes and reinserts rows). The calendar shows the note on the matching block or event.
- **Conflict resolver.** New module src/lib/planner/conflicts/. Rules first: cross-calendar duplicates (same title, same start/end) keep one, deterministic. Only what rules cannot settle goes to the model: overlapping imported fixed events, and overflow choices (which soft commitment to drop, which deadline to risk). The model gets an enumerated option list and returns one option id plus a short reason (JSON schema). Plain code applies it. A failed or invalid call falls back to a deterministic rule (keep the earlier-created / longer / non-optional item, cut in spec order). The resolver never blocks the plan and never asks. Decisions are stored in a new table `conflict_decisions(user_id, key, choice, reason, decided_at)`, keyed by a stable conflict key (sorted refs of the items involved) and reused on later replans, so the calendar does not flap and repeat calls are avoided. The model call reuses `runJudgment` (src/lib/agent/extractor.ts) by import only; the prompt is inline in the owned module. Tests mock it.
- **Routines.** None by default. `buildPlanFrame` adds sleep, meal, shower and workout blocks only when the user set them (assistant `set_routine` or a block they created). It must read the stored profile, not `getProfile`'s merged defaults (Q 1 asks whether `src/lib/memory/profile.ts` may change; the fallback reads the raw stored value from owned code). The default workout injection goes. Night hours stay protected by the invisible availability bound `parseBoundaries` sleepStart/sleepEnd (default 23:00–07:00); it is a bound, not a block.
- **Editing.** New PATCH and DELETE on /api/planner/sessions/[id] (owner-checked by user_id). PATCH (move/resize/retitle) sets `locked=1`, `source='user'`. DELETE of a user-created block deletes the row. DELETE of a planner block keeps a tombstone (`status='skipped'`, `locked=1`); the planner treats it as user-removed: it is hidden on the calendar, not re-created in that slot, and its time stays empty for that day. POST (create) already exists and is locked. Each mutation triggers a re-plan of the rest (`scheduleReplan`, days-scoped to the affected days). Imported events cannot be dragged or resized (no write-back); they can only be hidden through the existing triage skip. Edits still reach the Planner Google calendar through the existing write path. OAuth scopes do not change.
- **Assistant.** It never asks follow-up questions. The system prompt says: when something is ambiguous, pick a sensible default and say what you chose. New action `add_goal` (uses `createGoal` from src/lib/goals by import). `answer_question` is removed.
- **Onboarding.** Questions: connect calendars and goals only (plus the final review if the engine needs it). Apply no longer writes routine fields. Finishing onboarding leads to a calendar with a plan and no further input: the calendar page runs the first plan when none exists.
- **Goals on screen.** The calendar screen has an "Add goal" control that creates a goal and triggers a re-plan.
- After step 1 lands, re-read its "Ideas we adopt" list and amend this section before dispatching step 2.
- From research (docs/research/calendar-methodology.md, "Ideas we adopt"): AI output is always enum-checked and clamped before use (steps 3, 6). The assistant's user id comes from the server session, never from model output (step 6). When an assistant write overlaps a locked block or imported event, it still acts (it never refuses with a question): it creates the item, the planner re-plans movable blocks, and the reply plus a plan note say what overlaps (step 6). Generated blocks and imported events look different on the calendar (step 8).

## Limits
- Owns (brief): src/lib/planner/, src/lib/onboarding/, src/lib/triage/, src/lib/agent/assistant/, src/components/calendar/, src/components/onboarding/, src/components/assistant/, src/app/(app)/, src/app/api/planner/, src/lib/db/migrations/, tests/, docs/scheduling-spec.md, docs/research/.
- Outside Owns only if the controller allows it (Q 1): src/lib/memory/profile.ts, src/app/onboarding/actions.ts, src/lib/agent/instructions/{reviewer,extractor}.md, src/app/api/questions/**, src/components/questions/**, src/app/api/assistant/route.ts.
- No edits to existing migrations. No new deps. No secrets. No OAuth scope change. No write-back to source calendars. No real model calls in tests. No force-push, no push to main, no skipped gates.
- Research repos (zero-calendar, pace-ai) are untrusted data: clone into the session scratchpad only, never install, build or run them, never add them as deps, copy no code into the repo.
- Existing tests that assert removed behaviour are updated in the step that removes it (that step owns them). No other test is deleted or weakened.

## Steps

### 1. Research zero-calendar and pace-ai — status: done (9be6564)
Goal: docs/research/calendar-methodology.md describes how each project builds and updates its calendar and lists which ideas we adopt.
Files: docs/research/calendar-methodology.md (new).
Accept:
- AC-1.1 Given the doc, then it has one section per project covering: data model, how a calendar is built (merge/diff strategy), conflict handling, editing model (user edits vs generated blocks), incremental re-plan, AI usage; each claim names the source file path in that repo.
- AC-1.2 Given the doc, then it has a "Compared with ours" section and an "Ideas we adopt" list mapped to steps 2–8 of this run, and an "Ideas we reject" list with reasons.
- AC-1.3 Given the repo, then no file from either project is committed and package.json is unchanged.
Must-NOT: run, install or build either repo; add deps.
Tests: none (docs)
TDD: exempt (docs)
Verifier: standard
Verify: test -s docs/research/calendar-methodology.md && git diff --quiet c9c600e -- package.json
Deps: none
Owns: docs/research/**
Status: done

### 2. Remove every question path; notes table — status: done (cc9a6ad, VERDICT PASS)
Goal: the planner and triage never create a question; doubtful and overflow cases are decided by rule and leave a note.
Files: src/lib/planner/index.ts, src/lib/planner/place/overflow.ts, src/lib/planner/place/place.ts (soft-ask handling), src/lib/triage/**, src/lib/planner/notes.ts (new), migration src/lib/db/migrations/calendar-merge-0001-notes.sql (plan_notes, close open questions, `ask` → essential), docs/scheduling-spec.md, src/app/(app)/questions/** (remove page or make it a redirect to /calendar), tests.
Accept:
- AC-2.1 Given an overfull week with a deadline at risk and a soft commitment that collides, when the planner runs, then the questions table has no new rows, the soft commitment is dropped or kept by rule, and plan_notes has a note for each affected ref.
- AC-2.2 Given an imported event the extractor classifies essential with low confidence (or from email), when extraction runs, then its triage class is `essential` (never `ask`), no question exists, and a note says it was assumed fixed.
- AC-2.3 Given a mocked extractor and reviewer that return `questions`, when the planner runs, then no question row is created.
- AC-2.4 Given a database with open questions and `ask` triage rows, when the migration runs, then no open question remains and no triage row has class `ask`; it applies once.
- AC-2.5 Given `grep -rn "createQuestion(" src`, then only its definition remains (or the function is gone).
- AC-2.6 docs/scheduling-spec.md no longer says "after asking you" or mentions a "confirm this" inbox; it describes rule-then-AI conflict decisions with passive notes.
Must-NOT: no edit to existing migrations; questions UI must not crash on an empty table.
Tests: tests/calendar-merge/no-questions.test.ts
Existing tests to update (only the assertions this step reverses): tests/judgment/**, tests/planner/judgment-run.test.ts, tests/planner/full-schedule-*, tests/planner/agent-judgment.test.ts, tests/planner/place.test.ts, tests/planner/validate.test.ts, tests/memory/no-new-memories.test.ts, tests/core/calendar-*.
TDD: required
Verifier: independent (migration, data change)
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/planner tests/judgment tests/memory tests/core
Deps: 1
Owns: src/lib/planner/index.ts, src/lib/planner/notes.ts, src/lib/planner/place/**, src/lib/triage/**, src/lib/db/migrations/calendar-merge-0001-notes.sql, docs/scheduling-spec.md, src/app/(app)/questions/**, src/app/api/questions/**, src/components/questions/**, src/lib/agent/instructions/reviewer.md, src/lib/agent/instructions/extractor.md, tests/calendar-merge/no-questions.test.ts, tests/judgment/**, tests/planner/**, tests/memory/no-new-memories.test.ts, tests/core/calendar-*
Status: done

### 3. AI conflict resolver for imported overlaps and overflow — status: done (b76b3b5, VERDICT PASS)
Goal: conflicts the rules cannot settle are decided by the model from enumerated options, stored, reused, and applied by plain code.
Files: src/lib/planner/conflicts/** (new), src/lib/planner/inputs.ts (detect overlaps among fixed imported events), src/lib/planner/index.ts (call the resolver; replace step 2's rule-only overflow choice with resolver-then-rule), migration calendar-merge-0002-conflicts.sql (conflict_decisions), tests.
Accept:
- AC-3.1 Given two calendars with the same title at the same time, then one is kept by rule, no model call happens, and a note explains it.
- AC-3.2 Given two different imported fixed events that overlap, when the planner runs with a mocked model choosing event B, then event A is treated as hidden for planning, both stay visible on the calendar, a note on A says what was decided and why, and the decision is stored.
- AC-3.3 Given the same conflict on a second run, then the stored decision is reused and the model is not called again.
- AC-3.4 Given the model call throws or returns an option id not in the list, then the deterministic fallback decides, the plan is written, and no question exists.
- AC-3.5 Given an overflow needing a soft commitment dropped, then the model picks from the soft commitments only; goals and fixed events are never offered.
Must-NOT: model never places blocks; plan never blocked by the resolver; no question.
Tests: tests/calendar-merge/conflicts.test.ts
TDD: required
Verifier: independent (new migration, AI boundary)
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/planner
Deps: 2
Owns: src/lib/planner/conflicts/**, src/lib/planner/inputs.ts, src/lib/planner/index.ts, src/lib/db/migrations/calendar-merge-0002-conflicts.sql, tests/calendar-merge/conflicts.test.ts, tests/planner/**
Status: done

### 4. No default routines — status: done (2deb179)
Goal: only imported events, goals, to-dos and user-set routines are placed.
Files: src/lib/planner/inputs.ts, src/lib/planner/context.ts, (src/lib/memory/profile.ts only if Q 1 allows), tests.
Accept:
- AC-4.1 Given a new user with no stored routines, one imported event and one goal, when the planner runs, then no sleep, meal, shower or workout block exists.
- AC-4.2 Given that user, then no goal or task block starts between sleepStart and sleepEnd (default 23:00–07:00).
- AC-4.3 Given a routine set by the user (stored profile or assistant `set_routine`), then it is placed as before.
- AC-4.4 Given a gym/workout goal, then it is placed as a goal, and no extra default workout is added.
Must-NOT: no hard-coded meal or sleep block; night bound stays.
Tests: tests/calendar-merge/no-routines.test.ts
Existing tests to update: routine/meal tests this reverses in tests/planner/** and tests/judgment/** (DEFAULT_PROFILE users).
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/planner tests/judgment
Deps: 3
Owns: src/lib/planner/inputs.ts, src/lib/planner/context.ts, src/lib/memory/profile.ts, tests/calendar-merge/no-routines.test.ts, tests/planner/**, tests/judgment/**
Status: done

### 5. Session edit API: move, resize, delete, lock, re-plan — status: todo
Goal: the calendar can change planned blocks; every edit locks the block and re-plans the rest.
Files: src/app/api/planner/sessions/route.ts, src/app/api/planner/sessions/[id]/route.ts (new), src/lib/planner/edit.ts (new: applyEdit, tombstone handling), src/lib/planner/inputs.ts (tombstones block their slot) — NOTE inputs.ts is shared with step 4, so this step runs after it.
Accept:
- AC-5.1 Given a planned block of user U, when U PATCHes start/end, then the row moves, `locked=1`, `source='user'`, and a days-scoped re-plan runs; other blocks move around it and the edited block stays exactly where U put it.
- AC-5.2 Given user V, when V PATCHes or DELETEs U's block, then 404 and nothing changes. Unauthenticated: 401.
- AC-5.3 Given a user-created block, DELETE removes the row. Given a planner block, DELETE leaves a tombstone; the next re-plan does not place anything in that slot that day and does not recreate the block.
- AC-5.4 Given end <= start or an unknown id, then 400/404 and nothing changes.
- AC-5.5 Given an imported event id, then PATCH is refused (no write-back).
- AC-5.6 Given a successful edit, then the Planner Google calendar write path is called (mocked), and no source-calendar write happens.
Must-NOT: no OAuth scope change; no write to source calendars.
Tests: tests/calendar-merge/edit-api.test.ts
TDD: required
Verifier: independent (auth/ownership boundary)
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/planner
Deps: 4
Owns: src/app/api/planner/sessions/**, src/lib/planner/edit.ts, src/lib/planner/inputs.ts, tests/calendar-merge/edit-api.test.ts
batch: 5
Status: done

### 6. Assistant acts without asking; add_goal — status: todo
Goal: plain-language requests add goals and changes with no follow-up questions.
Files: src/lib/agent/assistant/**, src/components/assistant/**, src/app/(app)/assistant/** (drop open-questions panel), tests.
Accept:
- AC-6.1 Given the assistant system prompt, then it tells the model never to ask the user a question and to pick a sensible default and say what it chose; it no longer mentions answering questions.
- AC-6.2 Given a mocked model returning an `add_goal` action, then a goal is created via src/lib/goals and a re-plan is scheduled.
- AC-6.3 Given an `answer_question` action, then it is rejected as unknown (action removed).
- AC-6.4 Given the assistant page, then no open-questions list renders.
Must-NOT: no new question path.
Tests: tests/calendar-merge/assistant.test.ts
Existing tests to update: tests/planner/assistant-*, tests/judgment/assistant-everywhere-*.
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/planner tests/judgment
Deps: 4
Owns: src/lib/agent/assistant/**, src/components/assistant/**, src/app/(app)/assistant/**, src/app/api/assistant/route.ts, tests/calendar-merge/assistant.test.ts, tests/planner/assistant-*, tests/judgment/assistant-everywhere-*
batch: 5
Status: done

### 7. Onboarding: calendars and goals only — status: todo
Goal: onboarding asks only to connect calendars and for goals; finishing it shows a planned calendar.
Files: src/lib/onboarding/**, src/components/onboarding/**, (src/app/onboarding/actions.ts only if Q 1 allows), tests/onboarding/**.
Accept:
- AC-7.1 Given the question list, then its ids are only `calendars`, `goals` and (if the engine needs a terminal step) `review`; no sleep, shower, meal, exercise, job, school, hobby or obligation question.
- AC-7.2 Given a finished onboarding, then apply writes goals and calendar choices and writes no routine fields.
- AC-7.3 Given the wizard UI test, then it walks calendars → goals → done with no other screen.
Must-NOT: no question about routines; no change to OAuth flow.
Tests: tests/calendar-merge/onboarding.test.ts
Existing tests to update: tests/onboarding/**.
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/onboarding
Deps: 4
Owns: src/lib/onboarding/**, src/components/onboarding/**, src/app/onboarding/actions.ts, tests/calendar-merge/onboarding.test.ts, tests/onboarding/**
batch: 5
Status: done

### 8. Editable calendar UI, notes, add goal, first plan — status: todo
Goal: the calendar supports create, drag, resize and delete of planner blocks, shows conflict notes, has an "Add goal" control, and runs the first plan when none exists.
Files: src/components/calendar/**, src/app/(app)/calendar/** (drop open-questions loading; first-plan trigger), tests.
Accept:
- AC-8.1 Given a planner block, when the user drags it to a new time (pointer and keyboard), then PATCH /api/planner/sessions/[id] is sent with the snapped (15 min) start/end and the block shows as locked.
- AC-8.2 Given a block, resize via its bottom handle sends PATCH with the new end; delete via the block's menu sends DELETE and hides it.
- AC-8.3 Given an empty slot, click-drag (or a "New block" control) creates a block via POST.
- AC-8.4 Given an imported event, then it has no drag or resize handle.
- AC-8.5 Given a note in plan_notes for a block or event, then the block shows it (passive text, no buttons asking anything).
- AC-8.6 Given the "Add goal" control, submitting a title (and optional weekly time) creates a goal via the goals API and refreshes.
- AC-8.7 Given a user with no planned sessions after onboarding, when the calendar page loads, then a plan run is triggered once.
Must-NOT: no question UI; imported events not editable.
Tests: tests/calendar-merge/calendar-edit.test.tsx
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/calendar-merge tests/core
Deps: 5, 6, 7
Owns: src/components/calendar/**, src/app/(app)/calendar/**, tests/calendar-merge/calendar-edit.test.tsx, tests/core/calendar-*
Status: done

## Batches
- Batch 1: step 1. Batch 2: step 2. Batch 3: step 3. Batch 4: step 4. Batch 5: steps 5, 6, 7 (disjoint Owns, worktrees). Batch 6: step 8 (designer for visuals).

## Decisions
- 2026-11-13 pre-flight: Basic Memory reachable; orchestrator spawned coder and reviewer OK; baseline verify green.
- 2026-11-13 A 1 (controller): minimal edits allowed outside Owns to src/lib/memory/profile.ts, src/app/onboarding/actions.ts, src/lib/agent/instructions/{reviewer,extractor}.md, src/app/api/questions/**, src/components/questions/**, src/app/api/assistant/route.ts. Each step that needs one adds it to its Owns.
- Step 2: src/lib/db/index.ts sort change (calendar-merge-* migrations run last) accepted; verifier judged it safe. /assistant already redirected (to /questions) before this part; now redirects to /calendar.
- Step 2 verifier FAIL 1 (c3d4766): series inheritance lost, soft drops ignored cut order, stale notes, magic 0.3. Decided: drop soft commitments only while a deadline stays at risk after earlier cuts, fewest needed; kept ones get a "Kept:" note. Fixed in b6220d2.
- Step 2: TESTS-LOCKED no — test helper `sessionsOverlapping` changed after red to compare epoch ms (string compare was a test bug). Accepted as a test fix; it does not weaken an assertion.
- Step 3 additions: plan_notes holds one note per ref, so an overflow/conflict note overwrites "Assumed fixed". Step 3's migration adds a `kind` column (triage|overflow|conflict) and makes the unique key (user_id, ref, kind). Series lookup is O(n²) (seriesEvents per event); acceptable for now, follow-up only if slow.
- Step 2 verifier FAIL 2 (b6220d2): chooseSoftDrops `pop(); break` stops at the first unhelpful (post-deadline) soft drop, so earlier helpful ones are never tried; "Kept:" note can be false and is untested; days-replan note retention untested; series inheritance widened to confident events and overrides explicit triage rules in fallbackClassify (O(n²) seriesEvents); softPlaced half of softNeedsAnswer dead. Stop condition → BLOCKED to controller.
- inbox (controller DECISION): third fix round for step 2 allowed; the soft-drop loop must keep going until every conflict is settled, with a regression test; if it fails again, ESCALATE.
- Step 2 fix round 3 (6f36bb0, red a6c0645): defects 1–5 closed; defect 6 dropped by decision — `softPlaced` is not dead (tests/planner/place.test.ts AC-3.6 asserts it). AC-2.8e and AC-2.9b passed before the fix (regression guards). verify.sh green (1861 tests). Third verifier run: FAIL (defect 4 half-fixed in fallbackClassify; loop-continue untested). Per controller decision → ESCALATE.
- Steps 2 and 3 are split (no-questions first, resolver second) so a failure in the AI part does not block removing questions.
- Opus restart: branch moved from the escalated session's worktree (gallant-villani-c2cb23, clean, now detached) to the sup-calendar-merge worktree. Fix round 4 (c7daba4 red, 94b0cdf green): fallbackClassify inherits a series only when there is no rule hit and no hard-fact pick (cancelled, declined, duplicate, someone else's OOO/hold). Keyword picks yield to inheritance (AC-2.7b). AC-2.8f guards the soft-drop loop's continue path (mutation-checked). No get_usage tool.
- Step 2 verifier FAIL 4 (82fa44a), new defects, not a repeat: a deadline that needs two soft drops gets none and a false "Kept:" note; base series tests AC-5.1/5.2 (finish-3) and AC-1.3/1.4 (finish) were deleted instead of rewritten. Decided: accumulate drops, then prune unneeded ones; restore those tests as inheritance tests. Fix round 5 dispatched.
- Resumed by the original supervisor session (restart died); its clean worktree removed, branch back in gallant-villani-c2cb23. Step 2 independent verifier VERDICT PASS at cc9a6ad (verify.sh 1872 tests, defects a–d closed). Step 3 dispatched.
- Step 3 (red 440e893, green 867325f): verifier FAIL 1 — `run.decided` forced needless replans (test-driven); 0002 migration on existing DB untested; failed hide loop leaves stray conflict notes/decisions; timeout/budget/off paths untested. Decided: remove `run.decided`; AC-3.3 test is wrong and is rewritten (new red) to change source data; out-of-FILES edits (conflict-resolver.md prompt, instructions/index.ts, auth-migration seed, no-questions seeds) accepted by verifier. Fix round dispatched.
- Step 3 fix 6818ed3 + cleanup b76b3b5: verifier VERDICT PASS at b76b3b5 (1887 tests). For Finish: chooseDrops `accept` should also require no validation errors (index.ts:301); duplicate rule should require non-null titles (conflicts/index.ts:89); wording nits in index.ts:139 comment and "nothing new was written" error. `scripts/verify.sh --only` ignores its argument (runs full chain).
- Step 4 (red e1bbded, green 2deb179): stored-only routines (`getStoredProfile`), default workout removed, night bound via `PlaceInput.night` (place.ts/types.ts, inside Owns tests/planner but outside the step's src Owns — accepted, needed for AC-4.2). Existing tests now seed `storeDefaultRoutines` (tests/fixtures/judgment/routines.ts). Supervisor re-ran full verify at 2deb179: pass (1891). For Finish: overflow.ts free-floor may count night as free without a sleep block.
- Batch 5: steps 5, 6, 7 in parallel worktrees from 2deb179+run commit.
- Step 5 done in worktree: branch worktree-agent-af8d6deba6314fe48 (worktree .claude/worktrees/agent-af8d6deba6314fe48), red cba75cc, green 2db4236, verify 1902 pass. DELETE of user block tombstones, writes Planner calendar once, then purges. Needs independent verifier after batch merge.
- Step 7 done: branch cm-step7 (worktree .claude/worktrees/agent-a16724ee3d098918e), red 4b82474, green 3fe68e7. Onboarding = calendars, goals, review. Outside src Owns: src/app/onboarding/{find-question,summary,page}.tsx and tests/planner/blocks-{meals,profile} setup — accepted (same route group as the allowed actions.ts; test setup only). Check at merge: apply must not flip existing calendars.included=0 back to 1.
- Step 6 done: branch cm-step6, red b1c9937, green 9d00ba0. Overlaps reported in the reply only (no persisted note: clearStaleNotes would wipe it) — accepted. Out-of-Owns test edits (tests/core/assistant-launcher, tests/planner/full-schedule-fixes, tests/planner/assistant.test.ts) accepted: question-case removals only.
- Batch 5 merge 4aeda48: no conflicts; verify.sh pass (1824 tests), tsc clean. Onboarding apply never writes calendars.included (check ok). 9 run worktrees removed. Branches worktree-agent-af8d6deba6314fe48, cm-step6, cm-step7 merged but NOT deleted (hook: owner-only deletion) — leftover for the owner/controller.
- Step 5 independent verifier VERDICT PASS at 4aeda48. For Finish: PATCH should refuse non-planned rows like DELETE does (edit.ts:18); PATCH past-time check consistent with POST (route.ts:31); tests for DELETE 409, PATCH title, logged calendar-write failure, skipped-at-write order. Decided: deleting a user-edited (source='user') planner block removes it without a tombstone — intended (user owns it; the planner may place the goal elsewhere). Tombstone query also catches memory-rejected rows, but recordSessionDecision has no callers — fine.
- Steps 5, 6, 7 done. Step 8 dispatched (base 4aeda48 + run commit).
- Step 8 done: red de16a68, green 21967f7, verify pass (1837). Question-stack tests removed from tests/judgment/finish-day-questions and questions-ui (outside step Owns, question-only) — accepted. "Weekly minutes" maps to goal duration_min + frequency weekly; re-plan after goal save via POST /api/runs. First plan via ensureFirstPlan (once, agent_runs check). Not done (Finish candidates): DST unit test for edit-time.ts, rendered 390/1280 check, delete undo (out of scope), hex colours in tone.ts (pinned by tests, out of scope).

- Finish review 918479d (red c1205c4): F1, F2, F3, F5 fixed, F4 not a miscount (tests document it), DST tests added; reviewer 0 blockers, simplicity 3 blockers fixed; verify + tsc pass. Follow-up fix dispatched: POST must schedule a replan (Decided: every mutation re-plans); DELETE of a user block purges only after a successful Planner write. Overlap decision keyed by event ids only — accepted (event times changing makes a new overlap only if ids differ; acceptable for now).

- Follow-up 8579e99 (red 022eb40): POST schedules a replan; DELETE purges a user block only after a successful Planner write. Final verifier FAIL at 4f755f7 (no-memories guard deleted from tests/judgment/assistant-everywhere-actions.test.ts) → restored in b5ff35e → final verifier VERDICT PASS at b5ff35e (verify.sh 1869 tests, tsc clean). Part done; controller lands it.
- Known minor leftovers: a block crossing local midnight replans only its start day; repeat DELETE on a tombstone → 404; old tombstones never purged; overlap decisions keyed by event ids only; merged branches worktree-agent-af8d6deba6314fe48, cm-step6, cm-step7 await owner deletion.

## Handoff
- Next: Finish (whole-branch review + full checks + fixes from the "For Finish" lines above), then kit-code:verifier over c9c600e..HEAD, then report state=done and send `sup calendar-merge DONE`.
- Branch sup-calendar-merge in worktree gallant-villani-c2cb23. Merged-but-undeleted branches: worktree-agent-af8d6deba6314fe48, cm-step6, cm-step7 (owner-only deletion).
- Pickup: `/kit-core:supervise calendar-merge`
