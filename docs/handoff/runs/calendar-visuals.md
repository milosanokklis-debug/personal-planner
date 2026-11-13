# Run: calendar-visuals — colour My Plan by block type, faint free/sleep

Brief: docs/handoff/calendar-visuals.md (issue #31). Branch: sup-calendar-visuals. Mode: pr. Tier: sonnet.

## Findings
- My Plan = `layer=plan` in src/app/(app)/calendar/page.tsx. Items = events (calendar fields, `title`, `eventKind`, `source`, `triageClass`) + planned sessions (`category`: routine|task|project|free; fixed/soft are never stored; sleep/meal/workout are `routine` sessions told apart only by title).
- Colour today: `itemTone` (tone.ts) = palette slot by `calendarId`; `railCalendars`/`filterHidden`/`LeftRail` list calendars with swatches (rail-filter.ts, left-rail.tsx, calendar-shell.tsx). Sessions all share one lavender tone.
- Free blocks: backdrop in layout.ts (`category === "free"`), z-0 in time-grid.tsx, text hidden under FREE_TEXT_MIN_MS.
- No DB change needed; the block type is derived from existing fields.

## Decided
- D1 New module src/components/calendar/block-type.ts: `blockTypeOf(item): { id, label }`. Rules, first match wins:
  free session → `free`; routine session with title /sleep|nap/i → `sleep`; routine /meal|breakfast|lunch|dinner|eat/i → `meal`; routine /workout|exercise|gym|run/i → `exercise`; other routine → `routine`; task session → `homework` (label "Homework"); project session → `project`; event with title /class|lecture|lab|course|seminar|exam/i → `class`; event with triageClass `ask` → `soft` ("Soft commitment"); every other event → `ob:<normalised title>` (lowercase, trimmed; digits kept so Job1 differs from Job2), label = the title as written. Done sessions keep their type.
- D2 Colour: fixed types take fixed CAL_PALETTE slots (homework 0, class 1, meal 2, project 4, exercise 5, soft 6, routine 7); obligation types hash into the remaining slot 3 plus any slot via `sourceColorIndex`, deterministic (same type id gives the same tone on every reload). Text contrast >= 4.5 stays (existing palette).
- D3 `free` and `sleep` use a faint tone: transparent fill (the no-alpha rule from ui-polish applies to coloured blocks only), 1px low-contrast dashed border, muted text. Sleep joins free as a backdrop (z-0, real height, no MIN_PX). Keep "no text under 25 min" and merge-adjacent behaviour. No done-check clutter.
- D4 Rail: the "Calendars" checklist becomes a block-type legend ("Block types"), one row per type present in the loaded items (swatch = type fill, name = label); the checkbox hides that type client-side (localStorage key `golem.cal.hidden-types`; SESSIONS_ID logic removed). No per-calendar colour picker or legend remains anywhere.
- D5 Do not touch src/lib/planner/**; no new deps; no DB columns.
- D6 Screenshots via Playwright against a throwaway DB (tests/fixtures/calendar-busy-week.ts or calendar-seed.ts; login recipe in docs/handoff/runs/ui-calendar-todo.md), saved in docs/screenshots/calendar-visuals/.

## Limits
- Owns: src/components/calendar/**, src/app/(app)/calendar/**, tests/core/calendar-*, docs/screenshots/calendar-visuals/**, this run file.
- Must NOT: touch src/lib/planner/**, add DB columns or deps, commit secrets or real data, force-push, push to main, skip gates, change plugins/.

## Steps
### 1. Block-type mapping and tone — status: done (commit 7a7095d, RED 8ee2657 locked)
Goal: D1–D3. New block-type module; `itemTone` colours by block type; free/sleep faint; update old per-calendar tests.
Files: src/components/calendar/block-type.ts (new), tone.ts, format.ts (replace colorKeyOf), tests/core/calendar-block-type.test.ts (new), tests/core/calendar-tone.test.ts and tests/core/calendar-finish.test.tsx (AC-F2 block rewritten to the new rule).
Accept:
- AC-1.1 Given sessions of category task/project/free/routine (titles Sleep, Dinner, Gym) and events titled "Job1", "Job2", "Chem class", when blockTypeOf runs, then ids are homework, project, free, sleep, meal, exercise, ob:job1, ob:job2, class.
- AC-1.2 Given two events with the same title on different calendars, then itemTone is identical; Job1 and Job2 tones differ; repeated calls give the same result.
- AC-1.3 Given every non-free/sleep type's tone, then text/fill contrast >= 4.5:1, the class has no `/NN` alpha, and homework, class, project, meal, exercise tones are pairwise distinct.
- AC-1.4 Given a free or sleep item, then its tone has a transparent background (no solid palette fill) and muted text.
Tests: tests/core/calendar-block-type.test.ts
TDD: required
Verifier: standard
Verify: scripts/verify.sh --only syntax,typecheck,lint,test
Deps: none
Owns: src/components/calendar/block-type.ts, src/components/calendar/tone.ts, src/components/calendar/format.ts, tests/core/calendar-block-type.test.ts, tests/core/calendar-tone.test.ts, tests/core/calendar-finish.test.tsx

### 2. Views and legend — status: done (commit 4001454, RED 1c47897 locked)
Goal: D3–D4. Time grid/month/year render with block-type tones; sleep as backdrop; rail legend by block type replaces calendar list.
Files: layout.ts (backdrop for sleep), time-grid.tsx, item-chip.tsx, month-grid.tsx, year-grid.tsx, rail-filter.ts, left-rail.tsx, calendar-shell.tsx, tests/core/calendar-rail.test.ts.
Accept:
- AC-2.1 Given items of several types, when `railTypes(items)` runs, then it returns one entry per type present, sorted by label, with the same fill itemTone uses; no calendar names appear.
- AC-2.2 Given hidden type ids, when `filterHiddenTypes` runs, then items of those types are dropped and others kept.
- AC-2.3 Given the rendered rail, then no "Calendars" heading remains and the heading "Block types" is present.
- AC-2.4 Given a sleep session in the week layout, then it lands in the backdrop list like a free block (real height, behind other blocks).
Tests: tests/core/calendar-rail.test.ts
TDD: required for AC-2.1, 2.2, 2.4; AC-2.3 via render or Playwright
Verifier: standard
Verify: scripts/verify.sh --only syntax,typecheck,lint,test
Deps: 1
Owns: src/components/calendar/layout.ts, src/components/calendar/time-grid.tsx, src/components/calendar/item-chip.tsx, src/components/calendar/month-grid.tsx, src/components/calendar/year-grid.tsx, src/components/calendar/rail-filter.ts, src/components/calendar/left-rail.tsx, src/components/calendar/calendar-shell.tsx, tests/core/calendar-rail.test.ts

### 3. Screenshots — status: done (commit de09ce1; superseded by 4–5)
Goal: D6. Week view screenshots desktop and phone showing coloured types, legend and faint free/sleep.
Files: docs/screenshots/calendar-visuals/week-desktop.png, week-phone.png.
Accept:
- AC-3.1 Given the dev server on a seeded throwaway DB, when /calendar?view=week opens at 1440x900 and 390x844, then both PNGs exist, blocks are coloured by type, free/sleep are near transparent, and no per-calendar legend shows.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/calendar-visuals/
Deps: 2
Owns: docs/screenshots/calendar-visuals/**

### 4. Fix: most events were "Soft commitment" brown — status: done (commit 2f021c3, RED 0814660 locked; known nit: /work\w*/ also matches Workout/Workshop events)
Goal: step 3's screenshot showed nearly every event brown because loadCalendarItems defaults triageClass to "ask", so the D1 `soft` rule caught them (Job1/Job2 included). New rule: events are never `soft` by triage; session category `soft` (if ever present) → `soft`; event title /\b(job|work|shift|internship)\w*/i → `ob:<title>` with its own colour; other events → `event` (label "Event") with one neutral solid slate tone (fill #3b4256, text #f4f7fb); class rule unchanged. Obligation colours hash into a pool that never equals the neutral tone, and "Job1" and "Job2" must get different colours (pick a hash that makes them differ, e.g. add trailing-number offset). Legend shows only types present.
Accept:
- AC-4.1 Given events "Job1", "Job2", "Dentist", "Chem class" with triageClass "ask", then ids are ob:job1, ob:job2, event, class and none is `soft`.
- AC-4.2 Given Job1 and Job2, then their tones differ; the `event` tone is not any CAL_PALETTE fill; contrast >= 4.5.
Tests: tests/core/calendar-block-type.test.ts (a new red commit is allowed to change earlier assertions that contradict AC-4.1; state which)
TDD: required
Verifier: standard
Verify: scripts/verify.sh
Deps: 3
Owns: src/components/calendar/block-type.ts, src/components/calendar/tone.ts, src/components/calendar/rail-filter.ts, tests/core/calendar-block-type.test.ts, tests/core/calendar-tone.test.ts, tests/core/calendar-rail.test.ts, tests/core/calendar-colors.test.ts, tests/core/calendar-finish.test.tsx

### 5. Re-take screenshots — status: todo
Goal: replace the week screenshots after step 4 (same recipe: next build + next start on a throwaway DB, extra rows incl. Job1/Job2, Dentist, class). Scroll the phone shot to the morning so free/sleep and a job block show.
Accept:
- AC-5.1 Given the new build, then week-desktop.png and week-phone.png show Job1 and Job2 in different colours, generic events in neutral slate, and no brown wall.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/calendar-visuals/
Deps: 4
Owns: docs/screenshots/calendar-visuals/**

## Decisions
- No questions to the controller: brief and code settle everything.
- Step 1 left calendar-colors.test.ts (AC-C1) and calendar-rail.test.ts (AC-4.2) red: they assert per-calendar tones; step 2 rewrites/retires them (inside tests/core/calendar-*). Obligation colours may collide with fixed-type slots; accepted. package-lock.json has an unrelated local modification: never commit it. `scripts/verify.sh --list` runs the suite; use `scripts/verify.sh` full or targeted vitest.
