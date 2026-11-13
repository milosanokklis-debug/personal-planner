# Run: assistant-everywhere

Brief: docs/handoff/assistant-everywhere.md (issue #33). Mode: pr. Branch: sup-assistant-everywhere. Tier: sonnet.

## Context (code reading)
- Chat UI: src/components/assistant/assistant-chat.tsx (`AssistantChat`, renders ALL open questions via `open.map`, sends to POST /api/assistant, shows schedule preview + plan review aside). Page: src/app/(app)/questions/page.tsx.
- Server: src/app/api/assistant/route.ts (GET history/info; POST applies actions then replans days). Actions: src/lib/agent/assistant/actions.ts (add_fixed_commitment, clear_range, set_routine, add_task, update_task, lock/unlock_session, answer_question with saveMemory:false). Prompt/context: src/lib/agent/assistant/chat.ts (context includes `memories`, open questions).
- Questions: src/lib/triage/questions.ts (createQuestion, listQuestions, answerQuestion, expireStaleQuestions), src/lib/triage/answer.ts (applyQuestionAnswer; UI path saves answer text as a preference memory).
- Shell: src/app/(app)/layout.tsx (mounts sidebar, MobileNav, main). Only the layout is edited to mount the launcher.
- GET /api/questions already lists open questions (via listQuestions). No `plugins/` dir exists here, so the brief's version-bump decision does not apply (logged).
- node_modules is absent in this worktree: orchestrators run `npm install --silent` first.

## Steps

### 1. Answer reuse and one-at-a-time question queue (triage)
Goal: before a question is asked or shown, earlier answers decide it automatically; the next pending question is exposed singly.
Files: src/lib/triage/**, tests/judgment/assistant-everywhere-reuse.test.ts
- New `src/lib/triage/reuse.ts`: `findReusableAnswer(db, userId, q)` looks at answered questions of the same kind with the same subject (event: same normalized title or same series/recurring id; email: same sender; otherwise same normalized prompt) and returns its answer class (required/optional/skip/skip_all). Only answered (not dismissed/expired) questions count; newest wins.
- `createQuestion` (questions.ts): if a reusable answer exists, store the new question already answered (answer, `answer_text` null, status answered) through the existing answer path with `saveMemory:false`, and return it; it never appears as open. `listQuestions(open)` also sweeps already-open questions the same way before returning (like expireStaleQuestions).
- New `nextQuestion(db, userId)` returns the single oldest open question or undefined (after expiry and reuse sweeps) and `listQuestions`/count semantics stay otherwise unchanged. Existing tests stay green.
Accept:
- AC-1.1 Given an answered question "Is Team standup required?" (event, title Team standup, answer skip), when a new open question about another event titled "Team standup" is created, then it is stored answered with answer skip, is not returned by listQuestions(open), and the event class is set as the existing answer path does.
- AC-1.2 Given an answered question about event "Dentist" answered required and an open question about a differently titled event, then the open question stays open.
- AC-1.3 Given two open questions that earlier answers do not cover, when nextQuestion is called, then it returns only the oldest; after answering it, the second is returned; then undefined.
- AC-1.4 Given an open question already in the DB matching an earlier answer, when listQuestions(open) runs, then it is answered and excluded; no memory row is created by reuse.
- AC-1.5 Given a dismissed/expired question with the same title, then it is never used as a reusable answer.
Tests: tests/judgment/assistant-everywhere-reuse.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/judgment tests/planner && npx tsc --noEmit
Deps: none
Owns: src/lib/triage/**, tests/judgment/assistant-everywhere-reuse.test.ts
Status: done (RED 6d6a0b8, GREEN 2ee23b3; tests locked; reviewers ran)

### 2. Assistant changes only what was asked; uses past answers
Goal: assistant actions never write memories or make unrelated edits; the model sees earlier answers to avoid re-asking.
Files: src/lib/agent/assistant/**, tests/judgment/assistant-everywhere-actions.test.ts
- Assert and enforce in `applyActions`: no action type inserts/updates `memories` rows (or any table beyond the one it names: planned_sessions, todos, profile settings, questions). Add a guard test over every action type that counts rows of `memories` before/after.
- chat.ts: remove `memories` from the model context (owner: "Memories should not exist"); add `answered_questions` (last 30: prompt + answer, no free-text beyond 200 chars) to the context so the model can answer like earlier ones. System prompt: "Change only what the user asked. Do not create memories or unrelated edits. Never ask a question an earlier answer already settles."
- answer_question action keeps `saveMemory:false`; it also does not touch other questions except through the reuse of step 1 (only the named question is answered by the action itself).
Accept:
- AC-2.1 Given each action type applied with valid input, then the memories table row count is unchanged.
- AC-2.2 Given actions [add_task "A"], then only one todos row is added and planned_sessions/profile/questions are untouched.
- AC-2.3 Given the context builder, when memories and answered questions exist, then the context JSON has `answered_questions` and no `memories` key.
- AC-2.4 Given the system prompt, then it contains the change-only and no-memory instructions.
Tests: tests/judgment/assistant-everywhere-actions.test.ts
TDD: required
Verifier: independent (LLM output → DB writes is a trust boundary)
Verify: npx vitest run tests/planner tests/judgment && npx tsc --noEmit
Deps: none
Owns: src/lib/agent/assistant/**, tests/judgment/assistant-everywhere-actions.test.ts
Status: done (RED a2fc6b5, GREEN 0cb5137; independent verifier VERDICT PASS; tests/planner/assistant.test.ts AC-6.3 deliberately rewritten: memories gone from context)

### 3. Floating assistant button and drawer on every screen
Goal: a bottom-right button on every signed-in screen opens the chat as a drawer; one question at a time; applied changes refresh the visible page live.
Files: src/components/assistant/**, src/app/(app)/layout.tsx, src/components/shell/** (minimal), tests/core/assistant-launcher.test.tsx
- New `assistant-launcher.tsx` (client): fixed bottom-right button (aria-label "Open assistant", icon), above mobile nav (safe-area aware); opens a right-side drawer (full width minus gutter at 390x844, ~420px on desktop) with `role="dialog"`, `aria-modal`, labelled title, Esc closes, focus moves in and is trapped, focus returns to the button on close; page behind stays visible on desktop (no navigation). Loads data on open via GET /api/assistant (history, info) and GET /api/questions. Hidden on /questions (same chat) and when assistant is disabled it shows the open questions only. No new dependencies.
- Refactor `AssistantChat` to support a `compact` drawer layout (no aside preview/plan review) and an `onApplied` callback; shows ONE open question at a time (first of open; next appears after answering). Keep /questions page working with the same component (one at a time there too).
- After a turn with applied actions or after answering a question: `router.refresh()` and `window.dispatchEvent(new CustomEvent("planner:changed"))`.
- Mount launcher in `src/app/(app)/layout.tsx` (only edit there). Do not edit calendar/todo/memory/goals components.
Accept:
- AC-3.1 Given the app layout, when rendered, then a button "Open assistant" exists; clicking it shows a dialog containing the chat without changing the URL.
- AC-3.2 Given the dialog is open, when Esc is pressed, then it closes and focus returns to the button; Tab cycles inside the dialog.
- AC-3.3 Given three open questions, when the chat renders, then exactly one question is shown; after answering it the next is shown.
- AC-3.4 Given a turn whose response has applied actions (stubbed fetch), then router.refresh and the planner:changed event fire.
- AC-3.5 Given the path /questions, then the launcher button is not rendered.
Tests: tests/core/assistant-launcher.test.tsx
TDD: required
Verifier: standard
Verify: npx vitest run tests/core tests/judgment && npx tsc --noEmit && npm run lint
Deps: 1, 2
Owns: src/components/assistant/**, src/app/(app)/layout.tsx, src/components/shell/**, src/app/(app)/questions/page.tsx, tests/core/assistant-launcher.test.tsx
Status: done (RED a3d11b7, GREEN aae86b7; reviewers ran; screenshots in step 4 must confirm 390x844 layout)

### 4. Screenshots and end-to-end check
Goal: run the app with seeded data and capture screenshots: launcher button on the calendar, drawer open over the calendar (desktop 1440 and 390x844), a single question shown, an applied change visible.
Files: docs/screenshots/assistant-everywhere/**
Accept:
- AC-4.1 Screenshots exist: calendar-button.png, drawer-desktop.png, drawer-mobile.png, one-question.png (and any extra), no horizontal scroll at 390.
- AC-4.2 Drawer at 390x844 fits the viewport; the button does not cover the mobile nav.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: scripts/verify.sh && ls docs/screenshots/assistant-everywhere
Deps: 3
Owns: docs/screenshots/assistant-everywhere/**
Status: done (82e8d2b screenshots; polish 739a256 from design audit: touch heights, main pb-20, aria)

## Batches
- Batch 1: steps 1, 2 (disjoint Owns; run one at a time, simpler merges).
- Batch 2: step 3.
- Batch 3: step 4.

## Limits (from the brief)
- Owns: src/components/assistant/**, src/lib/agent/assistant/**, src/lib/triage/**, the app shell layout file, src/components/shell/** (minimal edit).
- Do not edit calendar, todo, memory or goals components; refresh them via router.refresh / events.
- Keep the /questions page working. Model replies {reply, actions}; code validates every action. Assistant actions never write memories.
- No new dependencies. Never bypass hooks. Every push goes through scripts/independent-review.sh.

## Decisions
- 2026-11-13: no `plugins/` dir in this repo, so the brief's version-bump decision is moot.
- 2026-11-13: scripts/verify.sh targeted runs use vitest + tsc; full verify.sh at batch merge and Finish.
- 2026-11-13: no questions to the controller; the brief, code and defaults settle everything.
