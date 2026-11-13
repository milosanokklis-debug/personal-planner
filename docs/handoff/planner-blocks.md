# Part: planner-blocks

## Owner's words
"The priority should be on larger homework blocks that are called homework time; within them it should list the assignments rather than saying the assignment name. This will let the user understand what they are actually doing in that window."
"Needs to be more realistic meal times."
"Routines can be flexible lowkey, should not force them into it so all should be preferred."
"The AI can determine times for how long these [long-term goals, far-off tests, scholarships] will take and schedule time for them."

## Done means
- Planner places larger "Homework time" blocks (merge adjacent assignment chunks into one block, e.g. 1.5–3h) instead of one block per assignment; each block lists the assignments it covers (title + est. minutes) and the to-do link for each. Block title is "Homework time".
- Meal times come from the onboarding profile (wake time, preferred meal times/lengths); sensible realistic defaults when "don't care" (e.g. breakfast within 1h of waking, lunch 11:30–13:30, dinner 17:30–19:30, 30–45 min).
- All routines are preferred/flexible (shrink/move per overflow rules), never hard-locked.
- Sleep, shower, exercise goals, job commute buffers and weekly obligations from the profile feed placement. Long-term goals / far-off tests get AI-estimated prep time scheduled as Projects with weekly minimums.
- Each block carries a block type / obligation key (e.g. job id) usable by the calendar for color coding (coordinate with calendar-visuals' merged code).
- Tests for homework merging, meal windows from profile, and defaults.

## Owns
- `src/lib/planner/**`, planner prompt files in `src/lib/agent/instructions/planner*.md`, new migration `planner-blocks-*.sql` if needed.
- Read the profile via the getter exported by onboarding-wizard; do not edit `src/lib/profile/**`.

## After
onboarding-wizard

## Mode
pr

## Tier
Tier: sonnet — placement changes in one module; design settled here and in docs/handoff/scheduling-spec.md.

## Decisions so far
- docs/handoff/scheduling-spec.md (owner-approved) still governs placement order and overflow; code places, agents judge.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
