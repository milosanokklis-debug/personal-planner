# Part: calendar-visuals

## Owner's words
"On the My Plan tab there should not be different calendars with colors per calendar, it should be a color for each obligation or block type, like a Job1 block or a Job2 block or a Homework Block all color coded."
"Too much on the calendar adds to stress, free times and sleep times should be almost transparent or empty."

## Done means
- My Plan calendar colors blocks by block type / obligation (each job gets its own color: Job1, Job2; Homework time; Class; Meal; Exercise; Project; Soft commitment …), not by source calendar. Remove per-calendar color pickers/legend; show a block-type legend instead.
- Colors are deterministic per obligation (stable across reloads), use the existing design tokens, and keep text contrast accessible.
- Free and sleep blocks render almost transparent (very faint or empty, no heavy fill or label clutter); they must not draw the eye.
- Tests for the color mapping; desktop + 390x844 screenshots of week view in the PR.

## Owns
- `src/components/calendar/**`, `src/app/(app)/plan/**` (or wherever the My Plan page lives — confirm), calendar color/legend helpers.
- Do not edit `src/lib/planner/**` (planner-blocks owns it). If a block lacks a type/obligation field you need, read existing fields (category, source, goal/job id); ask the controller before adding DB columns.

## After
None.

## Mode
pr

## Tier
Tier: sonnet — single-module UI change with the design settled here.

## Decisions so far
- Earlier decision: free blocks render as a full-width backdrop behind other blocks, merged when adjacent, no text under 25 min. Keep that, but make them near-transparent; apply the same to sleep.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
