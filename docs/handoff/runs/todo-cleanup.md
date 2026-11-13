# Run: todo-cleanup — drop plan review + generic AI to-dos, group to-dos by work chunk, more spacing

Brief: issue #32 / docs/handoff/todo-cleanup.md. Branch: sup-todo-cleanup. Mode: pr. Tier: sonnet.

## Findings (survey)
- "Plan review" = `PlanReview` card in src/components/assistant/assistant-chat.tsx (prop `plan`), fed by src/app/(app)/questions/page.tsx, acting through POST src/app/api/planner/sessions/[id]/route.ts (accept/reject/move). Tests: tests/planner/assistant-restore.test.tsx ("R2 plan review"), tests/planner/full-schedule-fixes-2.test.tsx (AC-FS3-1).
- Generic AI to-dos = src/lib/todos/maintenance.ts (`createMaintenanceTodos`: clean old emails, unsubscribe, review calendar, back up files), called from src/lib/planner/index.ts:132. Tests: tests/judgment/maintenance.test.ts and mentions in step5-leftovers/e2e/place tests. The planner reviewer (src/lib/agent/reviewer.ts) is judgment checking, not a to-do surface: keep.
- To-do list groups: today's sessions, "Carried over", "Anytime today" (src/lib/todos/index.ts getTodayView, src/components/todo/helpers.ts buildGroups, todo-view.tsx).
- Overlap: assistant-everywhere (parallel) owns src/components/assistant/**; we touch only the PlanReview block and the `plan` prop. Merge main before the push.

## Decided
- D1 Delete PlanReview, its `plan` prop, the page query feeding it, and the `[id]` sessions route (accept/reject/move) when nothing else uses it. Keep GET/POST of src/app/api/planner/sessions/route.ts.
- D2 Delete maintenance.ts and its call in planner/index.ts (one-line removal; no placement code edits). A new migration deletes undone `source='maintenance'` todos (done ones stay as history). Leave the 'maintenance' source value allowed so old rows stay valid.
- D3 Extractor prompt (src/lib/agent/instructions/extractor.md): every task must name a specific assignment/deliverable/obligation; never emit housekeeping (unsubscribe, clean inbox, organise files, review calendar). Code guard in src/lib/todos/email.ts `createEmailTodos`: skip tasks whose title matches a generic-maintenance regex (unsubscribe, clean/declutter inbox/email, organi[sz]e files, back up, review calendar).
- D4 Grouping: to-do page groups are (a) one group per today's session (the work chunk), then (b) loose to-dos grouped by due date (`Due Nov 14`, soonest first; `No due date` last). The "Anytime today"/"Carried over" groups go away; carried items keep their "Carried over" badge and join their due-date group. getTodayView returns the new groups; buildGroups/TodoGroup kinds updated. The calendar day panel (getSessionsWithTodos) is unchanged.
- D5 Spacing: `gap-3` between items, `gap-6` between groups, larger group header margin; keep 44px targets.
- D6 Do not edit src/lib/planner/** except the one call removal, nor src/components/calendar/**.

## Steps

### 1. Remove plan review
Goal: delete the Plan review card and its unused plumbing.
Files: src/components/assistant/assistant-chat.tsx, src/app/(app)/questions/page.tsx, src/app/api/planner/sessions/[id]/route.ts, tests/planner/assistant-restore.test.tsx, tests/planner/full-schedule-fixes-2.test.tsx, tests/planner/todo-cleanup-review.test.tsx
Accept:
- AC-1.1 Given the assistant page with upcoming agent sessions, when it renders, then no "Plan review" heading and no Accept/Skip/Move buttons appear.
- AC-1.2 Given the codebase, when grepping src for `PlanReview` and `plan-review`, then nothing matches; the chat, questions and answers still work.
Tests: tests/planner/todo-cleanup-review.test.tsx
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax,typecheck,lint,test
Deps: none
Owns: src/components/assistant/assistant-chat.tsx, src/app/(app)/questions/page.tsx, src/app/api/planner/sessions/[id]/**, tests/planner/assistant-restore.test.tsx, tests/planner/full-schedule-fixes-2.test.tsx, tests/planner/todo-cleanup-review.test.tsx
Status: done (963317c)

### 2. Remove generic to-dos
Goal: no maintenance to-dos generated or shown; extractor and email path produce only specific tasks.
Files: src/lib/todos/maintenance.ts (delete), src/lib/planner/index.ts (remove call and import only), src/lib/todos/email.ts, src/lib/agent/instructions/extractor.md, new migration under src/lib/db/migrations, tests/judgment/maintenance.test.ts (delete or rewrite) and other tests that reference it.
Accept:
- AC-2.1 Given mail from bulk senders, when the planner runs, then no todo with source 'maintenance' is created.
- AC-2.2 Given an existing undone source='maintenance' todo, when migrations run, then it is deleted; a done one remains.
- AC-2.3 Given an extractor task titled "Unsubscribe from newsletters" or "Clean out inbox", when createEmailTodos runs, then no todo is created; "Submit CS 301 lab 4" is created.
- AC-2.4 Given extractor.md, then it forbids generic housekeeping tasks and requires each task to name a specific assignment or deliverable.
Tests: tests/todos/cleanup-generic.test.ts
TDD: required
Verifier: independent
Verify: scripts/verify.sh --only syntax,typecheck,lint,test
Deps: none
Owns: src/lib/todos/maintenance.ts, src/lib/todos/email.ts, src/lib/planner/index.ts, src/lib/agent/instructions/extractor.md, src/lib/db/migrations/**, tests/judgment/maintenance.test.ts, tests/judgment/step5-leftovers.test.ts, tests/judgment/e2e.test.ts, tests/planner/place.test.ts, tests/todos/cleanup-generic.test.ts
Status: done (dcfd73b)

### 3. Group by work chunk and spacing
Goal: the to-do page always groups by work chunk (session) or due date; more space.
Files: src/lib/todos/index.ts, src/components/todo/**, src/app/(app)/todo/page.tsx, tests/goals/todos-today.test.ts, tests/goals/todo-ui.test.tsx, tests/goals/todo-anytime-ui.test.tsx, tests/goals/todo-grouping.test.ts, docs/screenshots/todo-cleanup/**
Accept:
- AC-3.1 Given to-dos in a session, loose with due dates, carried over, and with no date, when the view builds, then groups are: each session, then one group per due date ascending, then "No due date"; no group titled "Anytime today" or "Carried over".
- AC-3.2 Given a carried-over to-do, then it sits in its due-date group and still shows the "Carried over" badge.
- AC-3.3 Given the list, then items use gap-3 and groups gap-6 (asserted); desktop 1440x900 and 390x844 screenshots saved to docs/screenshots/todo-cleanup/.
Tests: tests/goals/todo-grouping.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax,typecheck,lint,test
Deps: 2
Owns: src/lib/todos/index.ts, src/components/todo/**, src/app/(app)/todo/**, tests/goals/**, docs/screenshots/todo-cleanup/**
Status: done (cf0f171)

## Limits
- Owns (brief): src/components/todo/**, todo page, plan-review UI/API/lib, to-do generation prompts in src/lib/agent/instructions/, src/lib/todos/**.
- Must NOT: edit src/lib/planner/** placement code (only remove the maintenance call), src/components/calendar/**; add dependencies; commit secrets; force-push; push to main; skip gates.
- Version bump: if plugins/ is touched, bump patch above main.

## Decisions
- Sonnet supervisor; survey done by supervisor. Steps 1 and 2 are disjoint but run one after another (single worktree).
