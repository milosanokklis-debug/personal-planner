# Run: ui-polish — solid colours, Google-Calendar-style layout, no page scrolling, remove the top cards

Brief: issue #23 (canonical; docs/handoff/ui-polish.md is not on origin/main). Branch: sup-ui-polish. Mode: pr. Base: origin/main at 4d3b64d. Tier: sonnet.
Pre-flight: gh auth ok; ls-remote ok; Basic Memory ok; orchestrator probe: coder + reviewer spawned OK.

## Findings (survey)
- Three cards = `stat` grid in src/components/calendar/calendar-view.tsx (Events this week/day, Planned hours, Sessions done) + `weekStats` helper. Remove; fold nothing big (the Day panel already lists sessions).
- Colours: src/components/calendar/tone.ts uses `bg-*-500/20` tints; sessions `border-dashed border-accent/60 bg-accent-band` (accent-band is rgb alpha .25). Today column and month bands also use `bg-accent-band` (translucent). App is dark-only (globals.css), so "light and dark" = dark; AA contrast in dark.
- Layout: (app)/layout.tsx `min-h-dvh` + sidebar fixed; page = PageHeader + `p-4 md:p-8` + Card; time-grid scroller is `maxHeight: calc(100dvh - 12rem)`; page scrolls as a whole.
- Logo: src/components/shell/brand.tsx shows a lucide CalendarCheck in an accent tile; no golem asset exists in the repo (rebrand part only renamed text). The brief's `src/components/layout/**` does not exist; the shell components are in src/components/shell/**.
- Fixture/seed from #20: tests/fixtures/calendar-seed.ts (see docs/handoff/runs/ui-calendar-todo.md step 1 for the login recipe). Subagents have the Playwright MCP.

## Decided
- D1 Palette: 8 solid, opaque fills (Tailwind `bg-<hue>-700`-class or custom hex tokens in globals.css `--cal-1..8`), white or near-white text with contrast ≥ 4.5:1 checked in a unit test (hex -> WCAG ratio). No `/NN` alpha anywhere in event/session styling. Sessions: solid `--accent-strong`-family fill with a 4px left accent stripe (border-l), no dashed borders. Done sessions: same fill plus the existing check mark.
- D2 Translucent non-event surfaces used by the calendar (today column band, month row band) also become solid tokens (`--today-bg`, `--band-bg`), so nothing in the calendar looks see-through.
- D3 Shell: `(app)/layout.tsx` becomes `h-dvh overflow-hidden` with the sidebar and a `main` that is a flex column with `min-h-0 overflow-y-auto` for ordinary pages; the calendar page opts out of main scrolling (its page root is `h-full flex flex-col overflow-hidden`, only the time grid / month / year body scrolls inside). Mobile: MobileNav stays as the top row of the h-dvh column.
- D4 Calendar page: no PageHeader and no Card wrapper. Compact top bar (one row): Today, prev/next arrows, title, Day/Week/Month/Year switcher right-aligned. TimeGrid scroller becomes `flex-1 min-h-0` (drop the `calc(100dvh - 12rem)`), header and all-day row stay sticky as now. Day view: grid panel to the right at ≥ lg, below grid on phone (keep, make it scroll internally).
- D5 Left rail (≥ md, collapsible, hidden on phone): small month mini-calendar (links to `?view=day&date=`, highlights today/selected, prev/next month via client state) and a "Calendars" list with swatch matching D1 colours and a checkbox each. Visibility is client state persisted in localStorage (key `golem.cal.hidden`); hidden calendars are filtered out of `items` client-side in a thin client wrapper (no server round trip). The calendars list comes from `loadCalendarItems`' items (calendars with at least one item in range) or a new small `loadCalendarList` in data.ts, whichever is simpler; planner sessions appear as a "Planned sessions" row. Keep the wrapper's item filter a single function so planner-judgment's layer toggle can plug in beside it.
- D6 Logo: no golem asset exists, so draw a small original golem-head SVG (stone block head, two eyes) as `src/app/icon.svg` (the favicon) and render the same mark inline in Brand (tile with the mark instead of the lucide icon). Called out in the PR.
- D7 Other pages: the main-scroll change in D3 gives them no whole-page scroll; check To-do/Goals/Accounts/Memory/Assistant/Settings render sanely at 1440x900 and 390x844; touch only styling in src/components/todo/**.
- D8 Month/Year views keep working: month grid fits the available height (rows `flex-1`) and scrolls internally if it can't; year grid scrolls internally.
- D9 Screenshots: Playwright MCP against `npm run dev` with a throwaway DB via tests/fixtures/calendar-seed.ts; never real data. Stored in docs/screenshots/ui-polish/ (before-*, after-*), calendar week + day at 1440x900 and 390x844. The "before" set is taken from unmodified origin/main code.
- D10 Do not touch planner, agent, memory or auth code; do not add dependencies; do not edit anything outside Owns. Calendar rail/top-bar files are new files under src/components/calendar/.

## Limits
- Owns (brief): src/app/(app)/calendar/**, src/components/calendar/**, src/app/(app)/layout.tsx, src/components/shell/** (the brief's "layout" folder), src/components/todo/** (styling only), src/app/globals.css, src/app/icon.svg, tests/**/calendar*, docs/screenshots/ui-polish/**, this run file.
- Must NOT: touch src/lib/planner/**, agent, memory, auth; add dependencies; commit secrets or real data; force-push; push to main; skip gates; copy Google branding or exact visuals.
- Keep #20's layout engine (src/components/calendar/layout.ts) and event detail dialogs working.
- planner-judgment runs in parallel and will add a layer toggle and question cards to the calendar after this part lands.

## Steps
### 1. "Before" screenshots — status: done (commit 202874b)
Goal: capture the current state (unmodified code) for the PR.
Files: docs/screenshots/ui-polish/before-{week,day}-{desktop,phone}.png.
Accept:
- AC-1.1 Given the dev server on the seeded throwaway DB, when /calendar?view=week and ?view=day are opened at 1440x900 and 390x844, then four before-*.png files exist and show the three stat cards.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/ui-polish/before-*
Deps: none
Owns: docs/screenshots/ui-polish/**

### 2. Solid colour palette and session style — status: done (commit 43b69fc, RED 1fbd247 locked)
Goal: D1–D2. Opaque event/session fills with AA text; solid today/band tokens; month/year dots and chips follow.
Files: src/components/calendar/tone.ts, item-chip.tsx, month-grid.tsx, year-grid.tsx, time-grid.tsx (colour classes only), src/app/globals.css (tokens), tests/core/calendar-tone.test.ts (new).
Accept:
- AC-2.1 Given every palette entry, when its text and fill colours are compared, then WCAG contrast ≥ 4.5:1.
- AC-2.2 Given itemTone for any event or session, then the returned classes contain no `/NN` opacity suffix, no `dashed`, and no `accent-band`.
- AC-2.3 Given a planned session, then its class list has a left border stripe and a solid fill; two different calendar ids map to palette entries by the existing `sourceColorIndex`.
Tests: tests/core/calendar-tone.test.ts
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-tone.test.ts tests/core/calendar
Deps: 1
Owns: src/components/calendar/tone.ts, src/components/calendar/item-chip.tsx, src/components/calendar/month-grid.tsx, src/components/calendar/year-grid.tsx, src/app/globals.css, tests/core/calendar-tone.test.ts

### 3. App shell without page scroll; calendar top bar; remove the three cards — status: done (commit 90ab9a1, RED 18818f9)
Goal: D3–D4, D8, D7 (shell part). Remove the stat cards and `weekStats`; compact top bar; grid fills the viewport.
Files: src/app/(app)/layout.tsx, src/app/(app)/calendar/page.tsx, src/components/calendar/calendar-view.tsx, time-grid.tsx (sizing only), day-view.tsx, day-sessions-panel.tsx, month-grid.tsx, year-grid.tsx (sizing only), src/components/shell/mobile-nav.tsx, tests/core/calendar-view.test.tsx (new, if rendering tests exist in the repo's setup; otherwise a source-level assertion).
Accept:
- AC-3.1 Given the calendar page, when rendered, then the text "Events this week", "Events this day", "Planned hours" and "Sessions done" is absent and no `variant="stat"` Card renders.
- AC-3.2 Given 1440x900 and 390x844, when /calendar (week, day, month) is open, then `document.documentElement.scrollHeight <= innerHeight` (no page scroll) and the time grid scroller has scrollHeight > clientHeight (the grid scrolls inside).
- AC-3.3 Given the top bar, then Today, prev/next, the range title and the Day/Week/Month/Year switcher sit in one row at desktop width, and the existing links/labels keep working.
Tests: tests/core/calendar-view.test.tsx
TDD: required for AC-3.1; AC-3.2/3.3 verified through Playwright
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-view.test.tsx tests/core/calendar
Deps: 2
Owns: src/app/(app)/layout.tsx, src/app/(app)/calendar/**, src/components/calendar/calendar-view.tsx, src/components/calendar/time-grid.tsx, src/components/calendar/day-view.tsx, src/components/calendar/day-sessions-panel.tsx, src/components/shell/mobile-nav.tsx, tests/core/calendar-view.test.tsx

### 4. Left rail: mini-calendar and calendar list — status: done (commit 488a675, RED 491d2f1)
Goal: D5.
Files: src/components/calendar/left-rail.tsx (new), mini-month.tsx (new), calendar-shell.tsx (new client wrapper that owns visibility state and filters items), data.ts (only if a calendar list loader is needed), calendar-view.tsx (mount rail), tests/core/calendar-rail.test.ts (new).
Accept:
- AC-4.1 Given a date and today, when the mini-month grid is built, then it has 6 rows × 7 days, marks today and the selected date, and each day links to `?view=day&date=<ISO>`.
- AC-4.2 Given a hidden calendar id set, when the filter function runs, then items from hidden calendars are removed and everything else (including sessions unless hidden) is kept.
- AC-4.3 Given desktop width, then the rail is visible with swatches that match the event colours and a checkbox per calendar; given phone width, then it is hidden; collapsing it hides it and the choice persists after reload.
Tests: tests/core/calendar-rail.test.ts
TDD: required for AC-4.1/4.2; AC-4.3 through Playwright
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-rail.test.ts tests/core/calendar
Deps: 3
Owns: src/components/calendar/left-rail.tsx, src/components/calendar/mini-month.tsx, src/components/calendar/calendar-shell.tsx, src/components/calendar/rail-filter.ts, src/components/calendar/data.ts, src/components/calendar/calendar-view.tsx, tests/core/calendar-rail.test.ts

### 5. Logo mark and other-page check — status: done (commit 3874818)
Goal: D6–D7.
Files: src/app/icon.svg (new), src/components/shell/brand.tsx, src/components/todo/** (styling only if a page still double-scrolls), src/app/(app)/layout.tsx (only if needed).
Accept:
- AC-5.1 Given the app, when any page loads, then the sidebar/mobile Brand shows the golem mark (no lucide CalendarCheck) and /icon.svg serves an SVG.
- AC-5.2 Given To-do, Goals, Settings/Accounts, Memory and Assistant at 1440x900 and 390x844, then no page has horizontal overflow and only `main` scrolls vertically.
Tests: none
TDD: exempt (visual)
Verifier: standard
Verify: npm run typecheck && npm run lint
Deps: 3
Owns: src/app/icon.svg, src/components/shell/brand.tsx, src/components/todo/**

### 6. "After" screenshots — status: done (commit 3f57e87; extra fix 197372a distinct session colour; review fixes 37b61de)
Goal: capture the finished state; confirm each acceptance by eye and by script.
Files: docs/screenshots/ui-polish/after-{week,day}-{desktop,phone}.png (+ month desktop).
Accept:
- AC-6.1 Given the finished branch and seeded DB, when the same views are shot, then after-*.png exist and show solid colours, no top cards, the left rail on desktop and no page scrollbar.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/ui-polish/after-*
Deps: 4, 5
Owns: docs/screenshots/ui-polish/**

## Decisions
- 2026-11-12: brief is issue #23 only; docs/handoff/ui-polish.md is not in origin/main. Followed the issue.
- 2026-11-12: no golem asset exists in the repo, so step 5 draws one (D6). Brief's `src/components/layout/**` mapped to `src/components/shell/**`.
- 2026-11-12: steps run sequentially (they share calendar-view.tsx / time-grid.tsx); no parallel worktrees.
- 2026-11-12: no controller session listed; questions file only; no open questions.
