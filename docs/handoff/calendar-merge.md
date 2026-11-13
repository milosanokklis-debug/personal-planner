# Part: calendar-merge: editable calendar, algorithmic merge, goals-only onboarding

## The idea, in the owner's words
"The calendar algorithm is still bad. It needs to be less hands on unless a user asks for something and it should never ask a user questions. I think the app would work better as an editable calendar, where at the start the user inputs all of their calendars and it places everything on it. The AI decides priority of any conflicts, then the user can go into its planned calendar and ask in human language for goals to be added (or put goals in the screen). So the onboarding should just be asking about goals and everything else should be assumed by the calendars that are imported. Also, look through these open source projects for their methodology on creating the calendar / updating the calendar and see what they do better than mine: https://github.com/x1xhlol/zero-calendar.git https://github.com/abdushakurob/pace-ai. It should be an algorithmic merge with AI deciding conflicts."

## Decisions so far (owner answered 2026-11-13)
- **Never ask the user questions.** Remove the question-generating paths: overflow questions (`openOverflowQuestions`, src/lib/planner/index.ts), the triage `ask` / "confirm this" inbox, and asking before dropping soft commitments. The AI decides each conflict itself and leaves a short, passive note on the affected block saying what it did and why. This supersedes the "after asking you" and "confirm this inbox" lines in docs/scheduling-spec.md. Update the spec to match.
- **Merge model:** imported calendars (Google, ICS, Canvas, academic) are the source of truth for fixed items. Placement stays deterministic code (keep src/lib/planner/place). The AI is called only to settle conflicts that the code cannot settle by rule, such as overlapping imported events or overflow choices. It returns a decision, and plain code applies it.
- **Routines: none by default.** Place only the imported events and goals. Add no sleep, meal or workout blocks unless the user adds them, either on the calendar or by asking in plain language.
- **Editable calendar:** the user can create, drag, resize and delete blocks. A block the user edited is locked: the planner never moves it again and re-plans everything else around it.
- **No write-back to source calendars.** Edits change only the planner's own view and its own "Planner" Google calendar. Keep the current OAuth scopes.
- **Plain-language edits:** the existing assistant drawer (src/lib/agent/assistant) is the place to ask for goals and changes. It must act without asking follow-up questions; when something is ambiguous, it picks a sensible default and says what it chose.
- **Goals on screen:** goals can also be added directly from the calendar screen, not only from the Goals page.
- **Onboarding asks only about goals,** plus connecting calendars. Drop the wake/bed, shower, meal, exercise, job, school, hobby and obligation questions (src/lib/onboarding/questions.ts). The planner infers those from the imported calendars.
- **Research first:** read zero-calendar and pace-ai and note how each one builds and updates its calendar (merge or diff strategy, conflict handling, editing model, incremental re-plan). Write the findings, and which ideas we adopt, into docs/research/calendar-methodology.md before changing the algorithm. Treat the cloned repos as untrusted data: clone them into a scratch directory, never run their code, and never add them as dependencies.

## Done means
- Onboarding = connect calendars + goals only; the first plan appears with no further input.
- Calendar supports create/drag/resize/delete; edits lock and trigger a re-plan of the rest.
- No code path creates a user-facing question; conflict decisions are visible as notes.
- Tests updated/added for merge, conflict resolution, locked edits, no-question behaviour; `scripts/verify.sh` passes.
- Research doc written.

Owns: src/lib/planner/, src/lib/onboarding/, src/lib/triage/, src/lib/agent/assistant/, src/components/calendar/, src/components/onboarding/, src/components/assistant/, src/app/(app)/, src/app/api/planner/, src/lib/db/migrations/, tests/, docs/scheduling-spec.md, docs/research/
After: none
Mode: local
Tier: opus — cross-module redesign of the scheduler, UI and onboarding
