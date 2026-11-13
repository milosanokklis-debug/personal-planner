# Part: memory-tab

## Owner's words
"Memory tab is a bit weird, I think it should be personalized of what the bot assumes about the person's calendar. Routines can be flexible lowkey, should not force them into it so all should be preferred. The about you should be saved all from the startup wizard, and learned preferences should not be recorded directly in this, only in database. Memories should not exist, when the assistant is asked to change something or alter something that should be the only change."

## Done means
- Memory tab is reframed as "What I assume about your schedule": a personalized, readable summary of the assumptions the planner makes (wake/sleep, meals, jobs, commute, classes, routines), each editable.
- Routines section: every routine shown and stored as "preferred" (flexible); no "fixed/forced" option.
- "About you" renders from the onboarding profile (onboarding-wizard part), with an edit link to redo that question.
- "Learned preferences" no longer shown in the UI (they stay in the DB only).
- "Memories" section removed from UI and no new free-form memories are created (stop memory-proposal writes; leave existing rows in the DB, unused by UI).
- Tests; desktop + 390x844 screenshots in the PR.

## Owns
- Memory page and components (`src/app/(app)/memory/**`, `src/components/memory/**` — confirm paths), `src/lib/memory/**`.
- Do not edit `src/lib/profile/**` (read via its getter) or `src/lib/agent/assistant/**` (assistant-everywhere owns it).

## After
onboarding-wizard

## Mode
pr

## Tier
Tier: sonnet — single page rework, design settled here.

## Decisions so far
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
