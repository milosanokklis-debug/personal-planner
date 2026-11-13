# Part: todo-cleanup

## Owner's words
"Way too many plan review, that does not need to exist."
"Visually there needs to be more gaps between items on the list."
"The added AI ones that are like 'unsubscribe from your blah blah' are dumb, get rid of those. Any task on todo should be specific, and I want tasks on there to be grouped by work chunks always. And all tasks should" (owner's sentence was cut off here — use judgment; likely "be tied to a real assignment/obligation").

## Done means
- Plan review items/cards/prompts are removed from the UI and no longer generated (delete the feature, its generation, and dead code; keep a migration-safe path for existing rows).
- No generic/maintenance AI to-dos (unsubscribe, clean inbox, etc.): remove them from generation prompts/code and hide/delete existing ones. Every generated to-do is specific (names the assignment/deliverable).
- To-do list always groups tasks by work chunk (the homework-time / work block they belong to, or due-date group when unscheduled).
- More vertical spacing between list items and groups.
- Tests for filtering + grouping; desktop + 390x844 screenshots in the PR.

## Owns
- `src/components/todo/**` (and todo list page), plan-review UI/API/lib wherever it lives (confirm and delete), to-do generation prompts in `src/lib/agent/instructions/` that produce todos, `src/lib/todos/**`.
- Do not edit `src/lib/planner/**` placement code (planner-blocks owns it) or `src/components/calendar/**`; ask the controller if you must.

## After
None.

## Mode
pr

## Tier
Tier: sonnet — removals and list UI; design settled here.

## Decisions so far
- Earlier spec (docs/handoff/scheduling-spec.md) listed maintenance to-dos (clean old emails) as low-priority Projects — the owner now overrides that: drop them entirely.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
