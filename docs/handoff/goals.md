# goals — goals/necessities/jobs sections, to-do lists, streaks

## Idea (owner's words, condensed)
Users put in personal goals (gym, homework, time needed for different tasks), necessities, jobs and work goals. From the
calendar it gives a to-do list for each session, with a built-in streak method that is easy to obtain and has a cute
little icon.

## This part
- Goals pages (tabs Goals / Necessities / Jobs / Work): CRUD forms with kind, title, duration per session, frequency (e.g. 3x/week), preferred times, deadline, priority, hard boundaries (e.g. "no gym before 7am", work shift times). These are the planner's inputs (core schema).
- To-do: today view grouped by planned session; check items off; quick-add; carry-over of unfinished items.
- Streaks: per user and per goal. A day counts when ≥1 to-do is completed; one freeze per week auto-applies; show a cute flame icon (custom SVG) with count and a small celebration animation on increment; milestone badges (3, 7, 30 days). Pure streak logic unit-tested with ET day boundaries.
- Polished, mobile-friendly UI.

## Done means
Goals entered through the UI appear in the DB in the shape the planner reads; to-dos check off and update streaks
correctly across days/timezone; verify.sh green.

Owns: src/lib/goals/**, src/lib/todos/**, src/lib/streaks/**, src/app/(app)/goals/**, src/app/(app)/todo/**, src/app/api/goals/**, src/app/api/todos/**, src/components/streak/**, migrations prefixed goals-*
After: core
Mode: pr
Tier: sonnet — CRUD, UI and streak logic on a design core already settles
