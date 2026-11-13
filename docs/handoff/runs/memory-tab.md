# Run: memory-tab — "What I assume about your schedule"

Brief: docs/handoff/memory-tab.md (canonical: issue #35). Branch: sup-memory-tab. Mode: pr. Tier: sonnet. Base: origin/main at 119f321.

## Decided
- Routines: user_profile routines are already start/end windows with no fixed flag. "Preferred" is wording and shape: labels say "Preferred"; no fixed/forced control exists or is added. Onboarding already writes flexible routines.
- About you reads getUserProfile(db, userId) from src/lib/profile (not edited). Each section has a "Change in setup" button that posts the existing redoSetup server action (src/app/onboarding/actions.ts), which keeps answers for prefill.
- Learned preferences and Memories leave the UI. Existing `memories` rows stay in the DB; planner context reads (listContextMemories) stay as they are.
- No new memory rows: proposeMemories becomes a no-op, recordSessionDecision stops inserting "decision" memories (the session change itself still happens), createMemory callers (triage/answer.ts UI answer path, api/planner/sessions POST) stop writing, and the /api/planner/memories routes are deleted. These callers sit outside Owns but are the only way to stop the writes; the change is minimal.
- Boundaries form (sleep, buffer, no-work hours) stays, moved into the assumptions page.

## Limits
- Owns: src/app/(app)/memory/**, src/components/memory/**, src/lib/memory/**, src/app/api/planner/memories/** (delete), tests/memory/**; one-line edits only in src/lib/triage/answer.ts, src/app/api/planner/sessions/route.ts, src/lib/documents/adapter.ts (stop memory writes).
- Do not edit src/lib/profile/** or src/lib/agent/assistant/**. If an assistant file calls a removed memory function, keep the export as a no-op instead.
- No new deps, no secrets, no force-push, no push to main, no skipped gates. Do not delete existing memories rows or add a migration.
- If plugins/ is touched, bump its patch version above main (not expected).

## Steps
### 1. Stop creating memories — status: done
Goal: no code path writes new free-form memories; assistant/user changes make only the change.
Files: src/lib/memory/index.ts, src/lib/triage/answer.ts, src/app/api/planner/sessions/route.ts, src/lib/documents/adapter.ts, src/app/api/planner/memories/** (delete), tests/memory/no-new-memories.test.ts.
Accept:
- AC-1.1 Given a planned session, when recordSessionDecision accepts, rejects or moves it, then the session changes and the memories table row count is unchanged.
- AC-1.2 Given proposeMemories is called with valid items, then no row is added and the result is ok.
- AC-1.3 Given a UI question answer with free text, when applyQuestionAnswer runs, then no memories row is added.
- AC-1.4 Given POST /api/planner/sessions adds a session, then no memories row is added; the session is created.
- AC-1.5 Given existing memories rows, then they remain in the DB and listContextMemories still returns the active ones.
- AC-1.6 The /api/planner/memories routes no longer exist.
Tests: tests/memory/no-new-memories.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/memory tests/planner tests/documents tests/core
Deps: none
Owns: src/lib/memory/index.ts, src/lib/triage/answer.ts, src/app/api/planner/sessions/route.ts, src/lib/documents/adapter.ts, src/app/api/planner/memories/**, tests/memory/no-new-memories.test.ts
Status: done

### 2. Reframe the Memory page — status: done
Goal: page titled "What I assume about your schedule": readable per-section summary from the onboarding profile and planner profile, each editable; routines preferred; no Memories, Proposed, Add memory or Learned preferences.
Files: src/app/(app)/memory/page.tsx, memory-manager.tsx (reduce to Boundaries), profile-editor.tsx, new src/components/memory/* if useful, tests/memory/assumptions-page.test.tsx.
Accept:
- AC-2.1 Given an onboarding profile with wake/bed, meals, a job with commute, classes, then the page renders those as readable assumptions (wake/sleep, meals, jobs, commute, classes, routines).
- AC-2.2 Given no onboarding profile, then the page still renders with defaults and a note that setup is not done, with a button to start setup.
- AC-2.3 The routines section labels every routine "Preferred" and has no fixed/forced control.
- AC-2.4 The page has no "Memories", "Add memory", "Proposed by the planner" or "Learned preferences" text, even when memories rows exist.
- AC-2.5 The About-you section renders from getUserProfile and has a "Change in setup" action using redoSetup.
- AC-2.6 Editing a routine window and saving still PUTs /api/planner/profile; boundaries still save.
Tests: tests/memory/assumptions-page.test.tsx
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax && npx vitest run tests/memory
Deps: 1
Owns: src/app/(app)/memory/**, src/components/memory/**, tests/memory/assumptions-page.test.tsx
Status: todo

### 3. Screenshots — status: todo
Goal: desktop and 390x844 screenshots of the page, saved under docs/screenshots/memory-tab/ for the PR.
Accept:
- AC-3.1 docs/screenshots/memory-tab/desktop.png and mobile-390x844.png exist and show the new page with no horizontal scroll.
Tests: none
TDD: exempt (visual check)
Verifier: standard
Verify: scripts/verify.sh
Deps: 2
Owns: docs/screenshots/memory-tab/**
Status: todo

## Decisions log
- 2026-11-13: sonnet supervisor; three sequential steps (steps 1 and 2 share the page's data path, no parallel).
- 2026-11-13: no get_usage tool seen; continuing.
- 2026-11-13: step 2 decisions: Preferred badge only on wake/sleep, meals, routines; redoSetup gets a confirm step; delete unused memory create/update/delete funcs in src/lib/memory (keep exports other src files import); document-import profile_fact stays a no-op (accepted, no new rows).
