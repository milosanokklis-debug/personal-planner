# ui-polish — solid colours, Google-Calendar-style layout, no page scrolling, remove the top cards

## Idea (owner's words)
"the colors are ugly, they should not be seethrough and I don't like the scrolling on the site. Look at google calendar as a layout guide for the calendar and remove those three big blocky things at the top"

## This part
- Colours: event and session blocks use solid, opaque fills (no transparency, no translucent tints, no dashed see-through sessions). One distinct colour per source calendar / category with readable text contrast (WCAG AA) in light and dark. Planned sessions get their own solid style (e.g. solid fill with a left accent stripe) instead of dashed outlines. Pick a tasteful, cohesive palette; no neon.
- Layout guide: use Google Calendar's general layout conventions as reference (do not copy its branding, logo or exact visuals):
  - The app fills the viewport (100dvh); the page itself does not scroll. Only the time grid scrolls internally; header, view switcher and all-day row stay fixed.
  - Compact top bar: Today button, prev/next arrows, the date range title, and a Day / Week (/ Month if cheap) switcher on the right.
  - Left rail on desktop: a small month mini-calendar for jumping to dates and the list of calendars with colour swatches and show/hide checkboxes; collapsible; hidden on phone.
  - Time grid: hour labels on the left, thin gridlines, a current-time red line, events as rounded solid blocks with title then time; overlapping events side by side (keep #20's layout engine).
  - Day view keeps its to-do panel on the right on desktop and below or in a tab on phone.
- Remove the three large summary cards/blocks at the top of the calendar page (find them on the calendar/dashboard page; screenshot before removal to confirm they are the three big cards). If any information in them matters, fold it into a small line in the top bar or the Day view panel.
- Other pages (To-do, Goals, Accounts, Memory, Assistant): no whole-page scroll where avoidable; consistent solid colours.
- The logo tile still shows a "P": replace it with the golem favicon mark from the rebrand.
- Check desktop first, then phone width. Before/after screenshots in the PR.

## Done means
No translucent event colours; the calendar page fits the viewport with only the grid scrolling; the three top blocks are gone; Google-Calendar-like top bar and left rail on desktop; verify.sh green; before/after screenshots at desktop and phone width.

Owns: src/app/(app)/calendar/**, src/components/calendar/**, src/app/(app)/layout.tsx, src/components/layout/**, src/components/todo/** (styling only), src/app/globals.css, tailwind theme tokens
After: none
Mode: pr
Tier: sonnet — visual polish on an existing layout engine
