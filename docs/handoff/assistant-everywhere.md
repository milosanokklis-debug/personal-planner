# Part: assistant-everywhere

## Owner's words
"Assistant should also have a little icon in the bottom right of every screen to open it and it can make changes while a user is looking at the calendar."
"It should look to answers to answer future ones, show one question at a time."
"Memories should not exist, when the assistant is asked to change something or alter something that should be the only change."

## Done means
- A small floating assistant button in the bottom-right of every signed-in screen opens the existing assistant chat as a panel/drawer (not a page navigation), so the user keeps seeing the calendar. Changes the assistant applies refresh the visible calendar/to-dos live.
- Pending questions the assistant asks are shown ONE at a time; before asking, it uses earlier answers (and similar answered questions) to answer or skip later ones automatically.
- When asked to change something, the assistant changes only that (no side-effect memory writes or unrelated edits).
- Keyboard accessible (Esc closes, focus trap), works at 390x844. Tests for one-at-a-time question flow and answer reuse; screenshots in the PR.

## Owns
- `src/components/assistant/**`, `src/lib/agent/assistant/**`, `src/lib/triage/**` (question answering/reuse), app shell layout file to mount the floating button (`src/components/shell/**` — minimal edit).
- Do not edit calendar, todo, memory or goals components; refresh them via existing data revalidation (router.refresh / events).

## After
None.

## Mode
pr

## Tier
Tier: sonnet — UI mount plus question-flow logic in an existing module.

## Decisions so far
- Earlier: /questions is the assistant chat; model replies {reply, actions}; code validates every action. Keep the /questions page working.
- Model-originated answers already save no preference memory; extend: assistant actions never write memories.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
