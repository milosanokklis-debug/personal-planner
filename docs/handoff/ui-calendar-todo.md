# ui-calendar-todo — fix the calendar layout and the empty to-do page

## Idea (owner's words)
"the UI is wack ... all of the calendar events are scrunched down and I cannot click them. Also, events are extreamly overlapping and illegable, and nothing is appearing in the todo section."
Seen on the live self-hosted site with real data from several linked Google accounts, Canvas and the planner.

## This part
Reproduce first with a realistic fixture: one week with ~60 events from 3+ calendars, many overlapping (all-day events, 3-5 concurrent meetings, 15-minute events, events crossing midnight, Canvas due-at-23:59 zero-length items, planner sessions), viewed at desktop and phone widths. Screenshot the broken state before fixing.

1. Calendar (week and day views):
   - Proper overlap layout: group overlapping events into clusters, assign columns, give each event width = 1/columns (Google-Calendar style), with a small offset/stack when a cluster exceeds ~4 columns and a "+N more" that opens the list.
   - Hour rows tall enough to read (e.g. 48–64px per hour at desktop), the grid scrolls vertically inside the view and opens scrolled to ~7am or the current time; events are not squashed into a fixed-height container.
   - Minimum rendered event height (~22px) so 15-minute and zero-length (due-date) items stay readable; zero-length Canvas due items render as a compact marker or in the all-day/deadline row.
   - All-day and multi-day events go in an all-day row, not the time grid.
   - Every event is clickable and keyboard-focusable and opens the event detail (title, time, calendar/source, link). Fix any overlay, z-index or pointer-events issue that blocks clicks.
   - Text truncates with ellipsis; title first, time second; colour per source calendar, legible in light and dark.
   - Timezone: render in the user's ET timezone consistently.
2. To-do page empty:
   - Find out why nothing appears: trace planned sessions → todos for "today" (ET day boundary), check the query, the grouping by session, whether the planner writes todo items for its sessions, and whether Canvas assignments / priority items should surface. Write a failing test that reproduces it, then fix the root cause.
   - If there is genuinely nothing planned, show a helpful empty state with "Run planner now" and "Add a to-do".
3. Keep the Northlane design. Check desktop first, then phone width.

## Done means
With the busy-week fixture, events are legible, non-overlapping in columns and every one is clickable; today's to-dos show for planned sessions; root cause of the empty to-do list is explained in the PR; verify.sh green; before/after screenshots at desktop and phone width in the PR.

Owns: src/app/(app)/calendar/**, src/components/calendar/**, src/app/(app)/todo/**, src/lib/todos/**, src/components/todo/**, tests/**/calendar*, tests/**/todo*, plus the minimal fix in src/lib/planner/** only if todo items are not written for sessions (say so in the PR)
After: none
Mode: pr
Tier: opus — layout algorithm plus a data bug that needs diagnosis
