# Calendar Scheduling Logic: Revised Spec (owner-approved, 2026-11-12)

Source: pasted by the owner verbatim as the logic the planner must follow. This overrides the scheduling parts of docs/handoff/planner-judgment.md where they conflict.

## Summary
The original tiers are mostly right. The main problem is that one ordered list does two different jobs: deciding what gets placed first and deciding what wins in a conflict. Separating those two fixes most of the issues.

Every item gets two properties: whether its time is fixed or flexible, and whether it is hard or soft (can it be dropped). Fixed-time items go on the calendar first, and a separate overflow rule decides what gets cut.

## Problems in the current logic
1. Obligations are placed too late. Club meetings and social events have fixed times, but they are placed after essentials, which are flexible. A workout could take the slot the club meeting needs. Anything with a fixed time should go on the calendar before anything flexible, even if it is lower priority.
2. Category names overlap. Necessities are defined as "non-flexible obligations", and tasks are described as "necessities". The agent will misclassify things unless each category has one unambiguous test.
3. Essentials aren't fully flexible. Meals have windows and showers have usual times. Sleep is missing entirely, and so is travel time between locations.
4. There is no overflow rule. When a week has more work than hours, the logic doesn't say what gets cut, shortened, or flagged.
5. Projects will starve. If they only get what is left after tasks, they get nothing in busy weeks, and then become emergencies.
6. Free time is both "last" and "after every task block". Those contradict each other, and if free time is just the leftovers, it is the first thing to vanish.

## Revised model
Six categories, each defined by whether its time is fixed and whether it can be dropped.

| Category | Original name | Time | Droppable? | Examples |
|---|---|---|---|---|
| Fixed commitments | Necessities | Fixed | No | Classes, work shifts |
| Soft commitments | Obligations | Fixed | Yes, with a warning | Club meetings, social events |
| Routines | Essentials | Flexible within a window | Can shrink, never drop | Sleep, meals, shower, workout |
| Tasks | Tasks | Flexible before the deadline | No | Assignments, emails needing action |
| Projects | Longstanding projects | Flexible, far deadline | Can be deferred | Scholarships, dev projects |
| Free time | Free time | Flexible | Has a protected minimum | Recovery, social time |

## Placement order
Fixed-time items go first, then flexible items in order of urgency.
1. Fixed commitments. Add travel buffers between locations.
2. Soft commitments. If one collides with a fixed commitment, flag it rather than silently dropping it.
3. Sleep and routines. Each has a window and a minimum duration, such as lunch between 11:30 and 2:00 for at least 30 minutes.
4. Tasks. Place them earliest deadline first, split into chunks of 45 to 90 minutes, aiming to finish a day before the deadline. Each task block is followed by a free block scaled to its length, such as 15 minutes per hour. Task blocks are color coded and link to their to-do list.
5. Projects. Give each a weekly minimum, such as two hours, so it always gets something. The minimum grows as the deadline approaches, and a project becomes a task once the deadline is within a week or two.
6. Remaining free time. Label what is left as wellbeing or social time, and warn if a day falls below a floor you set.

## Overflow rule
When the week doesn't fit, cut in this order:
1. Extra free time above the protected minimum
2. Project time above the weekly minimum
3. Routine lengths, down to their minimums
4. Soft commitments, last. A rule decides which are dropped or kept and leaves a passive note on the item; it never asks you.

If tasks still don't fit, the app tells you which deadline is at risk instead of producing an impossible schedule.

## Missing from the spec (to build)
- Rescheduling. Decide what happens when you miss a block or a new assignment appears. Suggested default: lock anything in the next few hours, plus anything you moved by hand, and only re-plan the rest, so the calendar doesn't reshuffle constantly.
- Confidence on AI guesses. If the agent infers that an email is a fixed commitment, a rule treats it as fixed and leaves an "Assumed fixed: <reason>" note instead of asking. Conflicts are decided by rule first, then by AI where the rule cannot choose, and each decision leaves a passive note.
- Estimate learning. Record how long tasks actually took and feed that back, since first estimates will be off.
- Energy preferences. Hard tasks should go in your best hours. This fits the user-defined criteria slot.

## Agent setup
The Sonnet agents should handle reading and judgment, and plain code should handle placement. Language models are good at reading emails and estimating effort, but unreliable at arithmetic-heavy placement such as overlaps and summed durations.

| Step | Handled by | Job |
|---|---|---|
| 1. Extract | Sonnet agent | Pull items from email, calendars, and homework. Classify them, estimate durations, and split tasks into to-do items. |
| 2. Place | Plain code | Place blocks using the placement order above. Deterministic, testable, and free to run. |
| 3. Validate | Plain code | Check hard rules: no overlaps, every task done before its deadline, routines present, free block after each task block. |
| 4. Review | Sonnet reviewer | Check judgment calls only. Was this email really a task? Is three hours plausible for that essay? Does the day look humane? |

Give the reviewer a specific checklist, since a second copy of the same model shares the first one's blind spots.

## Fit with earlier owner requests (controller notes)
- The Priorities page ranks items within a category; it never moves an item across categories or overrides the overflow order.
- Event triage (essential/optional/noise/ask) maps onto: fixed commitment / soft commitment / hidden; the old "ask" class is now essential with an "Assumed fixed" note.
- To-dos from email and maintenance to-dos (e.g. clean old emails) are Tasks (or low-priority Projects for maintenance); Google Docs goals and scholarships become Projects.
- Weekly "weatherman" copy still applies: copy last week's fixed commitments and work blocks first, then re-run placement for the rest.
