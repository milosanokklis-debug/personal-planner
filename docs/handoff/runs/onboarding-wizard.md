# Run: onboarding-wizard

Brief: docs/handoff/onboarding-wizard.md (issue #30). Mode: pr. Branch: sup-onboarding-wizard. Tier: opus.

## Context (code reading, 2026-11-12)
- A planner profile already exists: table `user_profile(user_id, data JSON)` (judgment-0001) with `getProfile`/`setProfile` in src/lib/memory/profile.ts (sleep, routines breakfast/lunch/dinner/shower/workout with start/end/minMin/perWeek, freeFloorMin, bestHours, projectWeeklyMinMin). The planner (planner/inputs.ts), triage, assistant chat and the Memory tab's profile editor read it. That file is outside Owns: import it, never edit it.
- Goals: src/lib/goals/index.ts `createGoal/updateGoal/getGoal`, kinds personal|necessity|job|work|homework|gym|other, `frequency` "daily|weekly|once|<n>x/week", `deadline` YYYY-MM-DD, `duration_min` 5-720, `constraints` incl. `{type:"shift",days,from,to}`, `preferred_times {days,windows}`. Validate with `validateGoalInput` (goals/schema.ts).
- Calendars: existing APIs POST /api/integrations/ics {url,label}, POST /api/integrations/canvas, GET /api/integrations/google (OAuth; callback redirects to /accounts), PATCH /api/integrations/calendars/[id] {included}. Tables linked_accounts, calendars, academic_periods.
- LLM: spawnClaude/envelopeValue/claudeBin/cliAvailable in src/lib/agent/cli/index.ts (Sonnet via `claude -p --json-schema`); tests fake the binary with PLANNER_CLAUDE_BIN (see tests/planner/assistant-cli.test.ts). Instruction loader src/lib/agent/instructions/index.ts has a closed name union (outside Owns), so onboarding reads its own `onboarding-*.md` from the same dir (PLANNER_INSTRUCTIONS_DIR override honoured); next.config already ships `src/lib/agent/instructions/*.md`.
- Auth: `requireUser()` (src/lib/auth/session.ts) redirects to /login. (app)/layout.tsx is the shell for every signed-in page.
- scripts/verify.sh has no `--only`/`--list`: it runs lint, typecheck, test. Targeted checks per step are `npx vitest run <files> && npx tsc --noEmit && npx eslint <paths>`.

## Steps

### 1. Profile data model and typed getter
Goal: a stable, documented `UserProfile` ("About you") stored per user, with wizard progress, readable via `getUserProfile`.
Files: src/lib/db/migrations/onboarding-0001-profile.sql, src/lib/profile/types.ts, src/lib/profile/index.ts, tests/onboarding/profile.test.ts
- Migration (add-only): table `onboarding_profile(user_id PK → users ON DELETE CASCADE, answers TEXT JSON NOT NULL DEFAULT '{}', current_step TEXT, status TEXT CHECK in ('in_progress','completed','skipped') DEFAULT 'in_progress', goal_ids TEXT JSON DEFAULT '{}', completed_at TEXT, created_at, updated_at)`.
- `types.ts`: exported `UserProfile` (version: 1) with sections: `sleep {wake, bed}`, `shower {minutes|null}`, `meals {breakfast|lunch|dinner: {time, minutes} | "dont_care"}`, `exercise {perWeek|null, perDay|null, minutes|null, kind?}`, `jobs[] {name, mode: in_person|remote|hybrid, days[], start, end, commuteMin?, schedule?: rigid|async, inPersonDays?}`, `school {enrolled, classes[]{name, days[], start, end}}`, `hobbies[] {name, perWeek, minutes}`, `obligations[] {name, perWeek, minutes}` (freelance/other weekly work), `goals[] {title, kind: long_term|one_off, deadline?, estimateHours?, estimatedBy: ai|user|default}`, `calendars[] {calendarId, purpose: work|school|personal|family|other|ignore, notes?}`, `status`, `completedAt`. Every field optional/nullable where a skip is allowed. JSDoc on every field; this is the contract for planner-blocks and memory-tab.
- `index.ts`: `getUserProfile(db, userId): UserProfile | null` (null when no row), `getOnboardingState(db, userId)`, `saveAnswer(db, userId, questionId, value, nextStep)`, `setOnboardingStatus(db, userId, status)`, `resetForRedo(db, userId)` (status back to in_progress, answers kept for prefill), `getWizardGoalIds/setWizardGoalIds`. Bad JSON in the DB reads as empty, never throws.
Accept:
- AC-1.1 Given a fresh user, when getUserProfile is called, then it returns null and getOnboardingState says not started.
- AC-1.2 Given answers saved for wake time and one in-person job, when getUserProfile is called, then the typed profile has sleep.wake and jobs[0] with mode in_person and commuteMin.
- AC-1.3 Given a completed profile, when resetForRedo runs, then status is in_progress and earlier answers are still returned.
- AC-1.4 Given a corrupted answers column, when getUserProfile is called, then it returns an empty profile without throwing.
Tests: tests/onboarding/profile.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding/profile.test.ts && npx tsc --noEmit
Deps: none
Owns: src/lib/db/migrations/onboarding-*.sql, src/lib/profile/**, tests/onboarding/profile.test.ts
Status: done (batch 1; RED c48fc75, GREEN 72e6f7a, TESTS-LOCKED checked)

### 2. Question engine: one question at a time, branching and prefill
Goal: a pure engine that, from answers so far plus synced-data context, returns the next question (or done), previous question, progress, and a prefilled suggestion.
Files: src/lib/onboarding/questions.ts, src/lib/onboarding/engine.ts, src/lib/onboarding/context.ts, tests/onboarding/engine.test.ts
- Question ids and order: wake → bed → shower → meals (breakfast, lunch, dinner; each time + minutes, or "dont_care") → exercise (per day or per week, minutes) → has_job → per job loop {name → mode → in_person: days+hours, commute; remote: rigid|async, rigid → days+hours; hybrid: which days in person, hours, commute} → another_job? → school (enrolled? → classes list, skipped/prefilled when Canvas or an academic period is linked) → hobbies (list) → obligations (freelance/other weekly) → goals (list: long-term or one-off with deadline) → calendars (connect Google / ICS / Canvas) → per linked calendar follow-ups {purpose, include?} → review.
- Answers from earlier steps answer later ones: e.g. bed defaults to wake − 8 h; breakfast default near wake + 30 min; a remote async job skips commute and hours; school prefilled "yes" when a Canvas account or academic period exists; a calendar named like a job/school is prefilled with that purpose; already-answered questions on redo are prefilled for confirmation.
- `context.ts` loads synced data (linked accounts, calendars with names, academic periods) for a user; engine functions take it as a plain object (no DB) so they are unit-testable.
- Each question: id, prompt text, input kind (time, minutes, choice, multi-day, list, text, confirm), options, `allowDontCare`, `skippable`, validation function.
Accept:
- AC-2.1 Given job mode in_person, when the next question is asked, then it is the commute question for that job.
- AC-2.2 Given job mode remote, then the next question is rigid vs async; given async, then hours and commute are never asked.
- AC-2.3 Given job mode hybrid, then the next question asks which days are in person.
- AC-2.4 Given a linked Canvas account, then the school question is prefilled with "yes" and marked for confirmation.
- AC-2.5 Given "dont_care" for lunch, then the answer validates and the lunch minutes question is skipped.
- AC-2.6 Given two linked calendars, then one purpose follow-up is asked per calendar, right after the calendars step.
- AC-2.7 Given any position, back returns the previous answered question and progress is monotonic in [0,1].
Tests: tests/onboarding/engine.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding/engine.test.ts && npx tsc --noEmit
Deps: 1
Owns: src/lib/onboarding/questions.ts, src/lib/onboarding/engine.ts, src/lib/onboarding/context.ts, tests/onboarding/engine.test.ts
Status: done (batch 2; branch: ow-s2; RED 7f59c2a, GREEN 7ef876b, fix a064153; TESTS-LOCKED checked)
Gaps for step 2b: no per-day exercise option (brief says per day or per week); the null-calendar-name fix has no test; a stored invalid job mode counts as answered.

### 3. Apply answers: planner profile, goals rows and AI estimates
Goal: finishing the wizard writes the planner profile and goals rows, idempotent on redo; AI estimates prep time and fills gaps.
Files: src/lib/onboarding/apply.ts, src/lib/onboarding/estimate.ts, src/lib/agent/instructions/onboarding-estimator.md, tests/onboarding/apply.test.ts, tests/fixtures/onboarding-* (fake claude bin)
- Profile patch through `setProfile` (import only): sleep start=bed end=wake; routines from shower/meals/exercise as flexible windows around the stated time (all "preferred", never forced); "dont_care" keeps the default routine.
- Goals via createGoal/updateGoal: each job → kind job with `shift` constraints (and commute folded into a constraint or notes, e.g. shift widened by commute); hobbies → personal with `<n>x/week` + duration; obligations → work with `<n>x/week`; long-term goals → personal/homework with frequency weekly and duration; one-offs (tests, scholarships) → homework/other with deadline, duration_min per session and frequency from the estimate. Wizard-created goal ids are stored; redo updates them, deactivates removed ones, never duplicates, never touches user-made goals.
- estimate.ts: one Sonnet call (spawnClaude + --json-schema) with the instruction file, given goals + the rest of the profile, returns per goal {estimateHours, sessionsPerWeek, sessionMinutes, rationale}. Deterministic fallback when the CLI is missing or fails (e.g. test 10 h over 2 weeks before the deadline, scholarship 6 h, long-term 2 h/week). Never blocks finishing.
- Calendar purposes: `ignore` → PATCH-equivalent `UPDATE calendars SET included=0` through a shared helper is outside Owns, so call the same SQL in apply.ts scoped by user_id; other purposes are stored in the profile only.
Accept:
- AC-3.1 Given wake 07:00 and bed 23:00, when applied, then getProfile shows sleep 23:00–07:00.
- AC-3.2 Given an in-person job Mon–Fri 09:00–17:00 with 30 min commute, then one job goal exists with a shift constraint on days 0–4.
- AC-3.3 Given a one-off "LSAT" with a deadline 8 weeks out and the CLI faked to return 40 h, then a goal with that deadline exists and its frequency and duration cover 40 h; with the CLI missing, the fallback estimate is used and profile.goals[0].estimatedBy is "default".
- AC-3.4 Given apply runs twice with the same answers, then goal count is unchanged; removing a hobby on redo deactivates its goal; a user-created goal is untouched.
- AC-3.5 Given lunch "dont_care", then the lunch routine equals the default.
Tests: tests/onboarding/apply.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/onboarding && npx tsc --noEmit
Deps: 1
Owns: src/lib/onboarding/apply.ts, src/lib/onboarding/estimate.ts, src/lib/agent/instructions/onboarding-*.md, tests/onboarding/apply.test.ts, tests/fixtures/onboarding-*
Status: done (batch 2; branch: ow-s3; RED d9474b3, GREEN d0e85f7, fix d41caf3; TESTS-LOCKED checked; VERDICT PASS)
Minor items, for step 2b or Finish: syncGoals forces active=1 (a goal the user turned off comes back on); answers with the same title share a key; no test for a CLI that exits non-zero or returns bad JSON.

### 2b. Engine and apply gaps from batch 2
Goal: close the gaps that batch 2's reviews and verifier found.
Files: src/lib/onboarding/questions.ts, src/lib/onboarding/engine.ts, src/lib/onboarding/context.ts, src/lib/onboarding/apply.ts, src/lib/onboarding/estimate.ts, tests/onboarding/engine-2b.test.ts, tests/onboarding/apply-2b.test.ts
- Exercise: first ask "per day or per week?" (exercise.unit day|week), then exercise.perDay or exercise.perWeek, then minutes. Apply maps perDay to a daily routine (perWeek = 7 × perDay, capped at 14).
- A stored invalid job mode does not count as answered (the engine asks again).
- Apply keeps a wizard goal inactive if the user turned it off by hand: only new goals get active=1, and updates never change `active` unless the goal left the answers.
- Tests cover a null calendar name, a CLI that exits non-zero or returns bad JSON (fallback used), and dont_care on redo restoring the default routine.
Accept:
- AC-2b.1 Given exercise.unit "day" and perDay 1 with 30 minutes, then apply gives a workout routine with perWeek 7 and minMin 30.
- AC-2b.2 Given jobs.0.mode "boat", then nextQuestion returns jobs.0.mode.
- AC-2b.3 Given a wizard goal set active=0 by the user, when apply runs again with the same answers, then it stays active=0.
- AC-2b.4 Given a calendar with null name, then prefill and the purpose question do not throw.
- AC-2b.5 Given the fake CLI exits 1 or prints bad JSON, then apply finishes and estimatedBy is "default".
- AC-2b.6 Given lunch had a time and is changed to dont_care on redo, then the lunch routine equals the default.
Tests: tests/onboarding/engine-2b.test.ts, tests/onboarding/apply-2b.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding && npx tsc --noEmit
Deps: 2, 3
Owns: src/lib/onboarding/questions.ts, src/lib/onboarding/engine.ts, src/lib/onboarding/context.ts, src/lib/onboarding/apply.ts, src/lib/onboarding/estimate.ts, tests/onboarding/engine-2b.test.ts, tests/onboarding/apply-2b.test.ts, tests/fixtures/onboarding-*
Status: done (batch 3; branch: ow-s2b; RED 9556f5b, GREEN afd1486; the two stale engine.test expectations and AC-2b.7 move to step 2c)

### 2c. Stale engine expectations and exercise unit on redo
Goal: the onboarding tests are green again, and switching exercise from per-week to per-day on redo uses the new unit.
Files: tests/onboarding/engine.test.ts (only :140 and :416 expectations, check :83), tests/onboarding/apply-2b.test.ts, src/lib/profile/types.ts (exercise.unit only), src/lib/onboarding/apply.ts, src/lib/onboarding/engine.ts if needed
- Update the two stale expectations to exercise.unit in their own test: commit (supervisor decision).
- Add `unit?: "day" | "week"` to UserProfile.exercise. Apply picks perDay or perWeek by unit.
Accept:
- AC-2b.7 Given perWeek 3 saved earlier and then unit "day" with perDay 1, when applied, then the workout routine has perWeek 7.
- AC-2c.1 `npx vitest run tests/onboarding` has 0 failures.
Tests: tests/onboarding/apply-2b.test.ts, tests/onboarding/engine.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding && npx tsc --noEmit
Deps: 2b
Owns: tests/onboarding/engine.test.ts, tests/onboarding/apply-2b.test.ts, src/lib/profile/types.ts, src/lib/onboarding/apply.ts, src/lib/onboarding/engine.ts
Status: done (batch 4; branch: ow-s2c; test fix ec1e8a6, RED 948c8fa, GREEN 1916159; TESTS-LOCKED checked; the simplicity review is left to Finish)

### 4. Wizard UI (full screen, one question at a time)
Goal: /onboarding shows one question at a time with back, skip and progress; calendar linking happens inside the wizard.
Files: src/app/onboarding/page.tsx, src/app/onboarding/actions.ts, src/components/onboarding/**, tests/onboarding/wizard-ui.test.tsx
- Server page: requireUser, load state + context, render the client wizard full-screen (no app shell). Server actions: answer, back, skip, skip-all ("Set up later" → status skipped), finish (runs apply, then redirect to /calendar).
- Client: one question card, progress bar, Back / Skip / Continue, keyboard friendly (Enter continues), prefilled suggestions labelled "We guessed this — confirm or change", "Don't care" button where allowed, list questions (classes, hobbies, goals) as add-row editors, calendar step with "Connect Google" (link to /api/integrations/google), ICS URL and Canvas inputs that call the existing APIs, then follow-ups per newly linked calendar. Review screen summarises answers before finish.
- Use existing ui components (button, input, label, card) and the app's tokens; works at 390x844 and desktop; accessible labels, focus moves to the new question.
Accept:
- AC-4.1 Given the wizard renders, then exactly one question is visible with Back, Skip and a progress indicator.
- AC-4.2 Given the user answers and continues, then the next question replaces it and the answer is saved server-side (reload resumes at the same step).
- AC-4.3 Given a dont-care-capable question, then a "Don't care" control is shown and submits.
Tests: tests/onboarding/wizard-ui.test.tsx
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding && npx tsc --noEmit && npx eslint src/app/onboarding src/components/onboarding
Deps: 2, 3
Owns: src/app/onboarding/**, src/components/onboarding/**, tests/onboarding/wizard-ui.test.tsx
Status: done (batch 3; branch: ow-s4; RED 96398cd, GREEN eedfe41, HEAD 08f974f; TESTS-LOCKED checked)
Open for later: Canvas form sends feedUrl only; calendar-purpose storage and buildSummary have no direct tests; layout not seen in a browser yet (step 6).

### 5. First sign-in redirect and Redo setup
Goal: a signed-in user with no onboarding row is sent to /onboarding once; Settings has "Redo setup".
Files: src/app/(app)/layout.tsx (tiny), src/app/(app)/settings/page.tsx (one link), src/lib/onboarding/gate.ts, src/app/onboarding/redo/route or action, tests/onboarding/gate.test.ts
- layout.tsx: one call `if (needsOnboarding(getDb(), user.id)) redirect("/onboarding")` — true only when status is in_progress (never started or unfinished). Completed and skipped users are never redirected. Returning from Google OAuth to /accounts while unfinished lands back in the wizard at the saved step.
- Settings: one "Redo setup" link that resets status to in_progress (keeps answers for prefill) and opens /onboarding.
Accept:
- AC-5.1 Given a user with no onboarding row, then needsOnboarding is true; completed or skipped → false.
- AC-5.2 Given Redo setup, then status is in_progress and the wizard opens prefilled with earlier answers.
Tests: tests/onboarding/gate.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding tests/core/shell.test.tsx && npx tsc --noEmit
Deps: 4
Owns: src/app/(app)/layout.tsx, src/app/(app)/settings/page.tsx, src/lib/onboarding/gate.ts, tests/onboarding/gate.test.ts
Status: done (batch 4; branch: ow-s5; RED 8bf0877, HEAD 2681a1b; TESTS-LOCKED checked)
Note: it also changed tests/core/gate.test.tsx (outside Owns, 2 lines). GATE-1 now seeds a completed onboarding first, which the redirect needs, and the supervisor accepted that. For Finish: resetForRedo keeps current_step, so a redo opens on review; it should start at the first question.

### 5b. End-to-end fixes: job arrays and redo start
Goal: a user with a job can finish the wizard, and redo starts at the first question.
Files: src/lib/profile/index.ts, src/app/onboarding/actions.ts (only if needed), tests/onboarding/e2e.test.ts
- saveAnswer creates arrays for numeric path segments (jobs.0.mode builds jobs: [{mode}]); an existing object with numeric keys is converted to an array when read back, for rows that were already saved.
- resetForRedo clears current_step, so the wizard opens at the first question with answers prefilled.
- An end-to-end test drives the server actions answer() through finish() for a user with an in-person job, a hobby, a one-off goal and a calendar purpose (mock requireUser like the other action tests), then checks status completed, the job goal, and getUserProfile().jobs as an array.
Accept:
- AC-5b.1 Given answers saved via saveAnswer at jobs.0.name and jobs.0.mode, then getUserProfile().jobs is an array of length 1.
- AC-5b.2 Given a wizard run to finish through the actions with one in-person job, then status is completed and a job goal exists.
- AC-5b.3 Given a completed profile, after redoSetup the wizard's current question is the first question (sleep.wake) with its saved value prefilled.
Tests: tests/onboarding/e2e.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/onboarding && npx tsc --noEmit
Deps: 5
Owns: src/lib/profile/index.ts, src/app/onboarding/actions.ts, tests/onboarding/e2e.test.ts
Status: done (batch 5; RED 5eafa87, GREEN e75d4b5, hardening 2240a88; TESTS-LOCKED checked; verify 1656/1656). Also fixed: a meal's minutes overwrote its time; redoSetup now stores the first question id (page.tsx resumes there); the profile.test call site changed from resetForRedo(db,U) to resetForRedo(db,U,null) because of the new argument (accepted).

### 6. Screenshots and profile contract doc
Goal: desktop and 390x844 screenshots of the wizard and a doc of the exported type for the PR.
Files: docs/screenshots/onboarding-wizard/*.png, docs/profile.md
- Run the app locally with a seeded test user (existing test-login pattern if any; otherwise a test DB and session row), capture a time question, a job-mode branch, the calendar step and the review screen at desktop and 390x844.
- docs/profile.md: the `UserProfile` type, field meanings, `getUserProfile` usage, and how wizard answers map to planner profile + goals.
Accept:
- AC-6.1 Screenshots exist for both sizes; docs/profile.md matches src/lib/profile/types.ts.
Tests: none (docs)
TDD: n/a
Verifier: standard
Verify: ls docs/screenshots/onboarding-wizard && npx tsc --noEmit
Deps: 5
Owns: docs/screenshots/onboarding-wizard/**, docs/profile.md
Status: done (ada7033; 8 PNGs and profile.md). Audit findings go to Finish: the focus ring is about 2.2:1; the review shows calendar UUIDs, the "Has_job" label and no job, hobby or goal details; the heading has no focus style; the calendars error uses role=status. Apply ignores school.classes, hybrid inPersonDays and the remote schedule. Skip is not shown on time questions such as sleep.wake, and the brief wants back and skip.

## Limits (from the brief)
- Owns: src/app/onboarding/**, src/components/onboarding/**, src/lib/onboarding/**, src/lib/profile/** (new), a new migration onboarding-*.sql, src/lib/agent/instructions/onboarding-*.md.
- May add a minimal redirect hook for first sign-in and one "Redo setup" link in Settings; keep those edits tiny. Ask the controller before editing any other file outside Owns.
- Tests under tests/onboarding/** and fixtures tests/fixtures/onboarding-*, and docs/screenshots + docs/profile.md for the PR, are part of the deliverable.
- Routines from the wizard are all "preferred" (flexible), never forced.
- Exported profile type must be stable and documented in the PR.
- No new dependencies. Never commit secrets. Never bypass hooks.
- Must NOT edit src/lib/memory/profile.ts, src/lib/goals/**, src/lib/agent/cli/**, src/lib/agent/instructions/index.ts, the integrations routes, or proxy.ts.

## Decisions
- 2026-11-12 Pre-flight: the coder and reviewer spawned OK; Basic Memory works; origin and gh auth OK; main is green (131 files, 1560 tests).
- 2026-11-12 scripts/verify.sh has no --only; targeted step checks are vitest + tsc + eslint on the step's paths. The full verify runs at batch merge and Finish.
- 2026-11-12 Storage: the new table onboarding_profile holds the "About you" answers. On finish the wizard also writes the existing planner profile (user_profile via setProfile) and goals rows, so the planner uses it right away. Confirmed by controller A1.
- 2026-11-12 Redirect: a user with no onboarding row (existing users included) is sent to the wizard once; "Set up later" marks it skipped. Google OAuth returns to /accounts, and the layout redirect brings an unfinished user back into the wizard, so the callback needs no edit.
- 2026-11-12 Onboarding reads its own instruction file (the shared loader's name union is outside Owns).
- 2026-11-12 Batches: 1 → (2 ∥ 3) → 4 → 5 → 6.
- inbox 2026-11-13T02:13Z: A1 yes, storage design as planned.
- 2026-11-12 Step 1 contract: answers are stored at dotted paths shaped like UserProfile (saveAnswer(db,u,"sleep.wake",v,next)). Days are "mon".."sun" strings in the profile; goals use 0-6 Mon..Sun, so apply maps them. Simplicity nits (Day alias, strftime constant) are left as they are.
- inbox A2: add one onboarding_profile seed INSERT to tests/core/auth-migration.test.ts AC-1.4 and touch nothing else in that file. The batch 2 merge orchestrator does it before the full checks.
- 2026-11-12 tests/planner/step5-fixes.test.ts AC-D2 is flaky: a 5 s timeout failed 1 of 3 solo runs. It was already there and is outside Owns, so it goes to the controller as a follow-up.
- 2026-11-12 Batch 2 merged (7eccab3, 2cca6f4) plus the A2 seed (9379eb1); verify passed 1629/1629. The hook blocks `git branch -d ow-s2 ow-s3` (the kit did not create them), so they stay as merged local branches. The pre-push flake on step5-fixes AC-D2 blocks pushes; Q3 asks to raise its timeout.
- inbox A3: raise only the two AC-D2 tests in tests/planner/step5-fixes.test.ts to a 30 s timeout. No other test or hook changes; note it in the PR. The batch 3 merge orchestrator does it.
- 2026-11-12 2b needs-decision. Two locked tests in engine.test.ts expect exercise.perWeek right after the meals, which AC-2b.1 changes. Decision: update those two expectations in their own test: commit. Also add exercise.unit to UserProfile, and apply chooses perDay or perWeek by unit (AC-2b.7, new red/green). A fresh orchestrator works on ow-s2b (RED 9556f5b, GREEN afd1486 so far).
- 2026-11-12 The hook blocks edits in another agent's worktree, so the 2b follow-up never ran (it is not a failure). New plan: merge ow-s2b at afd1486 together with ow-s4 at the batch 3 merge. Then step 2c runs in this checkout: the two test expectations (engine.test.ts:138, :416, check :83) plus AC-2b.7 (exercise.unit).
- 2026-11-12 Batch 3 merged plus the A3 timeout commit (HEAD 70620dd). Verify: 1644/1646; the only failures are the 2 expected engine.test expectations. Batch 4 = 2c ∥ 5.
- 2026-11-12 Batch 4 merged (HEAD 41ee8c2) and pushed. Verify passed 1651/1651. The merge also added `redirect: vi.fn()` to the next/navigation mock in tests/judgment/questions-ui.test.tsx (outside Owns, needed for the layout redirect; accepted). The pre-push independent reviewer passed, but it flagged a major bug: job answers are saved as an object rather than an array, so finish throws. That becomes step 5b, together with redo starting at the review screen.
- 2026-11-12 Finish: both reviewers found no blockers at 5ccf10c (origin/main merged; verify 1713/1713). Verifier round 1 FAIL: the list editors store only {name}, so classes, hobbies and obligations lack days, times or frequency, and goals lack kind and deadline. Apply drops name-only hobbies, obligations and classes without any message; the review shows "undefined"; step5-leftovers has a duplicate beforeEach. Fix: structured row fields per list question, plus defaults in apply for missing fields. Then verifier round 2.
- 2026-11-12 Verifier round 2 FAIL at eb084fe on a new, narrow defect: hours the user types for a goal are overwritten by the AI or fallback estimate (estimatedBy is never "user"). Round 1's defects 1-3, 5 and 6 are fixed. I judged this not to be "the same defects" and gave it one fix round; another FAIL means BLOCKED.
- inbox (controller DECISION, owner rule): push every commit to CI, squash-merge as soon as CI and the reviewers are green, and merge origin/main into the branch after main moves. Applied: push after each fix, and merge origin/main before the verdict. The guard still needs VERDICT PASS for HEAD before the merge.
- 2026-11-12 Batch 3 = 2b ∥ 4 (disjoint Owns). The UI renders questions generically by input kind, so 2b's new exercise.unit question needs no UI change.
- 2026-11-12 package-lock.json picked up a stray `hasInstallScript` line from npm install; step 1's orchestrator restores it.
