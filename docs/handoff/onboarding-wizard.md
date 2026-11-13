# Part: onboarding-wizard

## Owner's words
"I think an onboarding wizard that asks about what time people wake up, how long do they shower, optimal meal times and lengths (or not care), about workout / exercise goals per day or per week, different jobs they have whether in person (then need to ask about commute times), remote (have a rigid schedule or asynchronous) or hybrid, and other obligations like school, classes, should ask about hobbies, freelance or other work that wants to be a weekly obligation. And also, longer term goals, or one time things like a test that is far off that needs studying for or scholarships — the AI can determine times for how long these will take and schedule time for them. For setup wizard the AI should also ask for calendar links and questions about them right then so it is a one time thing, again one at a time."
"It should look to answers to answer future ones, show one question at a time."
"Basic design principle should be AI fill in as much data as possible about the person to make a cohesive schedule."

## Done means
- First sign-in (and a "Redo setup" entry in Settings) opens a full-screen setup wizard showing ONE question at a time, with back/skip and progress.
- Questions branch on earlier answers (e.g. in-person job → commute time; remote → rigid vs async; hybrid → which days). Questions already answerable from earlier answers or synced data are skipped or pre-filled for confirmation. "Don't care" is a valid answer for meal times/lengths.
- Covers: wake time, sleep, shower length, meal times + lengths, exercise goals (per day/week), each job (name, mode, hours, commute), school/classes, hobbies, freelance/other weekly obligations, long-term goals and one-off far-off items (tests, scholarships) with AI-estimated prep time, and calendar links (Google connect / ICS / Canvas feed) with follow-up questions about each linked calendar asked right then.
- Answers save to a structured user profile ("About you") in the DB, readable by the planner (export a typed getter, e.g. `getUserProfile(userId)`), and long-term goals / one-off items become goals rows (planner projects).
- Tests for branching logic and persistence; desktop + 390x844 screenshots in the PR.

## Owns
- `src/app/onboarding/**`, `src/components/onboarding/**`, `src/lib/onboarding/**`, `src/lib/profile/**` (new), a new migration `onboarding-*.sql`, wizard prompt files under `src/lib/agent/instructions/onboarding-*.md`.
- May add a minimal redirect hook for first sign-in and one "Redo setup" link in Settings — keep those edits tiny; ask the controller before editing any other file outside Owns.

## After
None. `planner-blocks` and `memory-tab` wait for this part (they read the profile).

## Mode
pr

## Tier
Tier: opus — new multi-step flow with branching, data model for the profile that two other parts consume.

## Decisions so far
- Profile is the single source for the Memory tab's "About you" (memory-tab part renders it).
- Routines from the wizard are all "preferred" (flexible), never forced.
- Exported profile type must be stable and documented in the PR so planner-blocks and memory-tab can import it.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main (CI diffs merge-base...HEAD), merging main to bump again if another part merged first.
