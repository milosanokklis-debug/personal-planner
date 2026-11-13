# Run: planner-blocks — homework-time blocks, realistic meals, flexible routines

Brief: docs/handoff/planner-blocks.md (canonical: issue #34). Branch: sup-planner-blocks. Mode: pr. Base: origin/main at 119f321.

## Decided
- Spec docs/scheduling-spec.md still governs placement order and overflow. Code places, agents judge.
- Homework merge is a post-placement pass in `place()` (src/lib/planner/place/place.ts, new file place/merge.ts for the pass): task blocks of one local day that touch, or are separated only by their own "recovery" free tail, merge into one block up to 180 min (never above). The merged block gets one recovery tail scaled by `freeAfterMin(total)`. A single leftover chunk stays one block. Title: "Homework time" for tasks with area `school` or kind `school|homework`; "Task time" for every other task. Existing no-free-after-task and no-overlap validator rules must still pass.
- `PlacedBlock` gains `items?: {ref: string; title: string; minutes: number}[]` and `blockKey?: string` (`homework`, `task`, `meal`, `sleep`, `shower`, `exercise`, `routine`, `project`, `free`, `soft`, `job:<goal id>` for work goals). `blockKey` is what the calendar may use for colour coding; calendar code is not touched here.
- Persistence: new migration `src/lib/db/migrations/planner-blocks-0001.sql` adds `items TEXT` (JSON array) and `block_key TEXT` to `planned_sessions`. `apply.ts` writes both. `todos.session_id` links to the block that covers the to-do (first block by start), taken from `items` as well as `todo_id`. The `planned_sessions.todo_id` column stays set to the first item's ref for old readers.
- Frozen merged blocks: `FrozenSession` gains `credits?: {ref, minutes}[]`; `buildJobs` credits each item's minutes. A frozen merged block is one board block, never one per item (the validator would flag overlaps).
- Meals: `Routine` gains `prefer?: "HH:MM"`. `pickPieces` chooses the start nearest to `prefer` inside the free window instead of the earliest. Preferred time comes from the stored profile window (memory profile: onboarding writes window = preferred time ±1 h, so prefer = window start + 60 min) when the user gave a time; for "dont_care" (the default window) use wake-based and realistic defaults: breakfast = wake + 30 min (within 1 h of waking), lunch 12:30 inside 11:30–13:30, dinner 18:30 inside 17:30–19:30, lengths 30–45 min (breakfast 20–30). The profile getter `getUserProfile` (src/lib/profile) is read-only; `src/lib/memory/profile.ts` (defaults) is not owned, so defaults are applied in `buildPlanFrame`.
- Routines are all preferred: window is a preference. On `routine-short` the existing widen-end retry also widens the start (2 h each side, twice), sleep excepted. Level>=2 shrink toward minMin already exists and stays.
- Profile feed: job commute buffers, exercise and weekly obligations already reach placement through onboarding apply (goals + memory profile); this part adds tests proving it and does not re-implement it. Long-term wizard goals (goal ids from `getWizardGoalIds` keyed `goal:*`, kind `personal`) become Projects with `weeklyMinMin = duration * sessions/week`, not routines. Far-off tests (homework goal beyond the 14-day horizon) already become Projects.
- No planner prompt file `planner*.md` exists (instructions are extractor.md, reviewer.md, outside Owns): no prompt change. The reviewer gets blocks with `items` and sees the real contents.
- Version bump: no plugins/ files touched, so none.
- Calendar rendering of `items` (listing assignments inside the block) is outside Owns. The sessions API and calendar data read path expose nothing new here; follow-up asked of the controller (Q 1).

## Limits
- Owns: src/lib/planner/**, src/lib/agent/instructions/planner*.md, src/lib/db/migrations/planner-blocks-*.sql, tests/planner/blocks-*.test.ts.
- Do not edit src/lib/profile/**, src/lib/memory/**, src/components/**, src/app/**, src/lib/onboarding/**. Existing tests stay green (tests/planner/*.test.ts); extend, do not delete or weaken any.
- No new deps, no secrets, no real model calls, no force-push, no push to main, no skipped gates.

## Steps
### 1. Merge adjacent task chunks into "Homework time" blocks — status: done
Goal: place() output has one block per run of task chunks, with `items`, `blockKey`, titled "Homework time"/"Task time".
Files: src/lib/planner/place/merge.ts (new), place.ts, types.ts, index.ts, tests/planner/blocks-homework.test.ts.
Accept:
- AC-1.1 Given three school tasks (60, 45, 45 min, deadlines later this week) and an empty day, when place() runs, then the task blocks on a day total at most 180 min each, there are fewer task blocks than chunks, every task block is titled "Homework time", and its `items` list each task's ref, title and minutes summing to the block length.
- AC-1.2 Given a merged block, then a free block with label "recovery" follows it, no block overlaps another, and validate() reports no error.
- AC-1.3 Given one non-school task (kind "job"), then its block is titled "Task time" with one item.
- AC-1.4 Given 6 h of school tasks in a day, then no block is longer than 180 min and total task minutes equal the estimates.
- AC-1.5 Given each task has a deadline, then every item ends before its deadline (validator task-past-deadline absent).
Must-NOT: no block over 180 min; no change to overflow order or deadline-at-risk reporting.
Tests: tests/planner/blocks-homework.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/planner
Deps: none
Owns: src/lib/planner/place/**, tests/planner/blocks-homework.test.ts
Status: done

### 2. Persist items and block key, link to-dos, frozen credits — status: done
Goal: merged blocks survive apply, replans and weekly copies; each to-do links to its block.
Files: migration planner-blocks-0001.sql, src/lib/planner/apply.ts, inputs.ts (frozen mapping), place/types.ts (FrozenSession.credits), place/place.ts (buildJobs credit), tests/planner/blocks-persist.test.ts.
Accept:
- AC-2.1 Given a run that places a merged Homework time block, when it is applied, then planned_sessions has one row titled "Homework time" with `items` JSON (ref, title, minutes) and `block_key` "homework", and category "task".
- AC-2.2 Given the same plan applied twice, then no duplicate rows and every item's to-do has `session_id` equal to that row.
- AC-2.3 Given a stored merged block inside the freeze window, when the planner replans, then its items' minutes are credited (the to-dos are not re-placed again in full) and no overlap error occurs.
- AC-2.4 Given an old database, then the migration applies once and existing rows keep working (items NULL).
Must-NOT: no edit to existing migrations; no overwrite of user-created or locked rows.
Tests: tests/planner/blocks-persist.test.ts
TDD: required
Verifier: independent (migration, data persistence)
Verify: scripts/verify.sh --only syntax && npx vitest run tests/planner tests/core
Deps: 1
Owns: src/lib/db/migrations/planner-blocks-0001.sql, src/lib/planner/apply.ts, src/lib/planner/inputs.ts, src/lib/planner/index.ts, src/lib/planner/place/types.ts, src/lib/planner/place/place.ts, tests/planner/blocks-persist.test.ts
Status: done

### 3. Realistic, flexible meals and routines — status: done
Goal: meals land near preferred times; routines are preferences that can move.
Files: place/place.ts (pickPieces prefer), place/types.ts, inputs.ts (defaults and prefer from profile and wake), index.ts (widen both sides), tests/planner/blocks-meals.test.ts.
Accept:
- AC-3.1 Given the profile wake 07:00 and "dont_care" meals, when placing an empty day, then breakfast starts 07:00–08:00, lunch 11:30–13:30, dinner 17:30–19:30, each 20–45 min.
- AC-3.2 Given a stated lunch at 13:00 for 40 min, then lunch starts at 13:00 (±5 min) and lasts 40 min when free.
- AC-3.3 Given a fixed commitment covering the preferred lunch, then lunch still happens (moved, no routine-short error), outside the fixed block.
- AC-3.4 Given an overfull day, then routines shrink toward minMin before anything is dropped, and none is silently dropped.
- AC-3.5 Given a sleep routine, then its window is not widened.
Must-NOT: no hard-locked routine; sleep never widened.
Tests: tests/planner/blocks-meals.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/planner
Deps: 2
Owns: src/lib/planner/place/place.ts, src/lib/planner/place/types.ts, src/lib/planner/inputs.ts, src/lib/planner/index.ts, tests/planner/blocks-meals.test.ts
Status: done

### 4. Profile feed, long-term goals as Projects, block keys — status: done
Goal: sleep, shower, exercise, job commute, obligations and goals from the profile shape placement; blocks carry `blockKey`.
Files: inputs.ts, place/place.ts (blockKey on every block), tests/planner/blocks-profile.test.ts.
Accept:
- AC-4.1 Given a wizard long-term goal (personal, weekly, 90 min), when the frame is built, then it is a Project with weeklyMinMin 90 and not a routine.
- AC-4.2 Given a far-off test goal (homework, deadline in 30 days), then it is a Project; with an estimate set it receives at least its weekly minimum in a normal week.
- AC-4.3 Given a profile with exercise 3x/week 45 min and a shower, then those routines are placed with that length and frequency.
- AC-4.4 Given onboarding applied with a job (commute 20 min), then placement keeps 20 min clear before and after the shift (shift widened).
- AC-4.5 Given any placed block, then it has a `blockKey` from the set in Decided (work goals `job:<id>`).
Must-NOT: do not edit src/lib/profile/** or src/lib/onboarding/**.
Tests: tests/planner/blocks-profile.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/planner tests/onboarding
Deps: 3
Owns: src/lib/planner/inputs.ts, src/lib/planner/place/place.ts, tests/planner/blocks-profile.test.ts
Status: done

## Decisions log
- 2026-11-12: sequential steps (all touch place.ts/inputs.ts), tier sonnet. No get_usage tool; continuing.
- No planner*.md prompt exists; step skipped, logged above.
- Step 1 done at df2a9ea. MR-4 resolved per controller: index.ts re-places around edited survivors (occupied time), merged blocks get fresh ids, only MR-4 precondition edited; `existing` field removed. Open for step 2: merged block stores only first item's todo until items persist (do not merge to main before step 2); simplicity review runs at Finish.
- Step 2 done at 39e612d. Controller-approved edit: planner-blocks-0001.sql appended to baseline in tests/todos/cleanup-generic.test.ts (SQLite can't re-add columns). AC-2.3 test corrected (2nd run was a no-op). Follow-ups (not fixed, outside Owns/pre-existing): frozen Free time merges with new free gap (place.ts ~421) -> duplicate overlapping Free row; weekly.ts:100 copy drops items/block_key.
- Step 3 done at c235166. Supervisor-approved edit: tests/planner/full-schedule-fill.test.ts AC-1.4 finds the to-do's block via todos.session_id (merged blocks hold only the first item in todo_id); assertions unchanged. Open minor: stated window equal to default is read as dont_care; start-widening applies to all non-sleep routines.
- Step 4 done at 068e322. Planner now places job shifts (it never read goal shift constraints, so commute buffers were never kept). Open: frozen blocks keep null block_key; frozen no-goal sessions keyed soft in output only; far-off homework without estimate defaults to 120 min/week; unused DAY1 in blocks-profile.test.ts (fix at Finish).
- (superseded) Step 1 (supervisor, resume): tests/planner/step5-midrun.test.ts MR-4 failed because merge could span a user-edited replaceable session. Chose option A: new `PlaceInput.replaceable?: Interval-like` field (existing user-edited session intervals), filled in inputs.ts/index.ts; merge skips any group overlapping them. Step 1 Owns widened to inputs.ts and index.ts (still inside the part's Owns). No existing test edited.
