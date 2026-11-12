# Run: ui-calendar-todo — legible, clickable calendar, a first-class Day view, and a working to-do page

Brief: docs/handoff/ui-calendar-todo.md (canonical: issue #17) plus inbox SCOPE+ (Day view). Branch: sup-ui-calendar-todo. Mode: pr. Base: origin/main at 97fa912.
Pre-flight: Basic Memory ok; orchestrator probe: coder spawned, reviewer spawned; gh auth ok; ls-remote ok.

## Findings (survey, read-only)
- Calendar: only Week/Month/Year tabs; `?view=day` exists but is a bare column. Day column fixed `h-[1152px]` (48px/h), items `top/height` in % of 24h, min 18px but two text lines → clipped. Lanes per whole cluster → every item in a long chain gets `100/lanes%`, no expansion. Timed items are plain divs with a `title` tooltip: no click, no role, no tabIndex, no detail view (this is "unclickable"; no z-index blocker found). Month chips sit inside a day Link. `DAY_MS` fixed 24h → off by 1h on DST days. `loadCalendarItems` (src/components/calendar/data.ts) drops `events.kind` and source/calendar, so no per-source colour and Canvas assignments look like events. Same invite on several Google accounts renders twice (no cross-account dedupe).
- To-do: `getTodayView` (src/lib/todos/index.ts:102-135) groups today's ET sessions; `buildGroups` (src/components/todo/helpers.ts:163) drops groups with zero todos. Only the agent path in src/lib/planner/apply.ts:124-133 inserts todos; the deterministic fallback (apply.ts:139-151, used whenever the agent fails) writes sessions only. Canvas assignments live in `events` (kind='assignment') and never reach the page. Skipped/moved sessions are not filtered. ⇒ Root cause: planned sessions exist but have no todo rows (fallback path or empty agent todos), and the page hides sessions with no todos; Canvas due items never surface.
- No Playwright dependency; subagents have the Playwright MCP. No seed script; login = `auth_sessions` row + `session` cookie (src/lib/auth/session.ts).
- scripts/verify.sh has no `--only`/`--list`: step checks use `npm run typecheck && npm run lint && npx vitest run <files>`; full verify.sh at batch merges and Finish.

## Decided
- D1 Timezone stays America/New_York (brief: "user's ET timezone"), but placement must be DST-correct (compute day start/end per date in ET, not start + 24h).
- D2 Layout: Google-style. Cluster overlapping items; greedy column assignment by start then longer duration first; each item expands right into free columns (width = span/columns). Clusters wider than 4 columns: show the first 4 columns, overflow items collapse into a "+N more" chip in that slot that opens a list of the hidden items. Min rendered height 22px; layout treats an item as at least 22px tall for overlap purposes so short items do not paint on top of each other.
- D3 Zero-length items (start == end, e.g. Canvas due 23:59) and Canvas `kind='assignment'` go to a "Due" strip in the all-day row area, not the time grid. All-day and multi-day events go in the all-day row. Midnight-crossers render on both days, clipped, with a continuation hint.
- D4 Event detail: each item is a `<button>` that opens a Radix Dialog/Popover (radix-ui already a dep) with title, time range in ET, source/calendar name, location if present, and link (htmlLink / Canvas URL) when present. Keyboard: Tab focuses, Enter/Space opens, Esc closes.
- D5 Colour per source calendar: deterministic from source/calendar id onto a small Northlane-compatible palette with legible text in light and dark; planner sessions keep their own accent.
- D6 Dedupe across accounts: same title + same start + same end from different Google accounts render once (detail lists all calendars). Done in data loading, not in the DB.
- D7 Hour height 56px desktop, 48px phone. Grid scrolls inside the view (fixed-height scroll container below the header) and opens scrolled to 7:00, or to one hour before now when today is in view and now is after 8:00.
- D8 To-do root-cause fix: (a) the deterministic fallback in apply.ts writes one todo per planned session it creates (title = session title, session_id set) — minimal planner fix, called out in the PR; (b) the to-do page shows every today session that is not skipped/moved, even with zero todos, with an inline "Add a to-do" for that session; (c) [dropped by inbox 16:48Z: email, maintenance and Canvas-derived to-dos come in the later planner-judgment part] groups are built from a source-agnostic shape (`kind: "session" | "unscheduled" | "carried"` plus room for more) so later sources plug in without UI rewrites; (d) when nothing at all is planned: empty state with "Run planner now" (reuse src/components/shell/run-now-button.tsx) and "Add a to-do" (focus quick add).
- D9 Day view is first-class (inbox SCOPE+ 16:44Z): tabs become Day / Week / Month / Year; prev / next / Today step by one day; layout = day timeline (same engine and chips as week) with a side panel "Sessions and to-dos" listing that day's planned sessions in time order, each with its to-dos (toggle done) — panel beside the timeline at ≥ lg, stacked below the all-day row on phone. Phone (< md) default when no `view` param is Day (client redirect with router.replace to `?view=day`); desktop default stays Week. Clicking a weekday header in Week opens that Day.
- D10 Screenshots: Playwright MCP against `npm run dev` with a throwaway DB (`DATABASE_PATH` under the scratch dir) seeded by a fixture script; never real credentials. Stored in docs/screenshots/ui-calendar-todo/ (before-*, after-*), 1440x900 and 390x844.
- D11 No controller session was given; no question needed the controller: everything above follows from the brief, the inbox and the code.

## Limits
- Owns (brief): src/app/(app)/calendar/**, src/components/calendar/**, src/app/(app)/todo/**, src/lib/todos/**, src/components/todo/**, tests/**/calendar*, tests/**/todo*, plus the minimal fix in src/lib/planner/** only because todo items are not written for sessions (say so in the PR). Plus docs/screenshots/ui-calendar-todo/** and this run file.
- Must NOT: touch auth (src/lib/auth/**, login/2FA) or Assistant files (src/app/(app)/assistant/**, src/lib/planner/agent*/assistant*) — those parts run in parallel; add dependencies; commit secrets or real data; force-push; push to main; skip gates.
- Keep the Northlane design (src/app/globals.css tokens; do not edit globals.css). Desktop first, then phone width.

## Steps
### 1. Busy-week fixture and "before" screenshots — status: done
branch: ui-cal-s1  batch: 1  commit: c334c62 (reviewer + simplicity ran; seed: 61 events, 5 calendars, 6 zero-length assignments, 1 midnight-crosser, 5 sessions today)
Login recipe: `DATABASE_PATH=<scratch>/p.db node --experimental-strip-types tests/fixtures/calendar-seed.ts` prints SESSION_COOKIE; dev: `DATABASE_PATH=<same> ALLOWED_EMAILS=test@example.test APP_URL=http://localhost:<port> GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=x TOKEN_ENCRYPTION_KEY=<any> DISABLE_SCHEDULER=1 npx next dev -p <port>`; cookie `session=<token>` path / ; `git checkout AGENTS.md` after next dev (it rewrites it). /todo uses real now (fixture today = 2026-11-12).
Goal: a reusable busy-week fixture and seed script, and screenshots of the broken state.
Files: tests/fixtures/calendar-busy-week.ts (≈60 events from 3+ Google calendars on 2 accounts incl. a duplicated invite, all-day + multi-day, 3–5 concurrent meetings, 15-min events, a midnight-crosser, Canvas due-at-23:59 zero-length assignments, planner sessions with and without todos, week of 2026-11-09 ET); tests/fixtures/calendar-seed.ts (seeds a throwaway DB at `DATABASE_PATH`: user, an `auth_sessions` row with a printed cookie value, fixture rows; refuses to run without an explicit DATABASE_PATH outside ./data); docs/screenshots/ui-calendar-todo/before-{week,todo}-{desktop,phone}.png.
Accept:
- AC-1.1 Given the seed script and a throwaway DATABASE_PATH, when it runs, then the DB holds ≥ 60 events across ≥ 3 calendars, ≥ 1 zero-length assignment, ≥ 1 midnight-crosser, and planner sessions for today.
- AC-1.2 Given the dev server on the seeded DB, when /calendar (week) and /todo are opened at 1440x900 and 390x844, then four before-*.png files exist showing the broken state.
Tests: tests/fixtures/calendar-busy-week.ts, tests/fixtures/calendar-seed.ts
TDD: exempt (fixture and screenshots)
Verifier: standard
Verify: npm run typecheck && npm run lint && ls docs/screenshots/ui-calendar-todo/before-*
Deps: none
Owns: tests/fixtures/calendar-*, docs/screenshots/ui-calendar-todo/**
Status: todo

### 2. Layout engine and calendar data — status: done
branch: ui-cal-s2  batch: 1  commit: bcb98cb (RED af84afd, locked; reviewer + simplicity ran; 893 tests pass) — verifier VERDICT PASS at bcb98cb
API: `dayLayout(items, date, hourPx=56): WeekDay`, `weekLayout(items, date, hourPx=56)`; WeekDay has `due: CalItem[]`, `more: MoreEntry[] {lane, top, topPx, count, ids}`; TimedPlacement has `left, width, topPx, heightPx(≥22), continuesBefore, continuesAfter` (old top/height %, lane/lanes kept). CalItem optional `eventKind, source, calendarId, calendars[{id,name}], url, location`. format.ts: `sourceColorIndex(key,size=8)`, `colorKeyOf(item)`. Known: `more` sits in lane 3 at cluster start (may be far from hidden items in long clusters) — step 4 to place it sensibly.
Goal: pure layout functions per D1–D3, D6 and per-source data, unit-tested.
Files: src/components/calendar/layout.ts, src/components/calendar/data.ts, src/components/calendar/format.ts (helpers only), tests/core/calendar-layout.test.ts (new), tests/core/calendar.test.ts (update only where the old lane rule is superseded).
Accept:
- AC-2.1 Given a cluster of 3 mutually overlapping events, when laid out, then each gets width 1/3 and distinct left offsets; given A overlapping B and C where B and C do not overlap, then B and C share a column and none of the three overlap visually.
- AC-2.2 Given an item whose right neighbour columns are free over its whole span, when laid out, then it expands into them (width > 1/columns).
- AC-2.3 Given 7 concurrent events, when laid out, then at most 4 columns render and the rest are reported as one "+N more" entry with N = 3 and the hidden ids.
- AC-2.4 Given a 15-minute and a 0-minute timed item, when laid out, then the rendered height is ≥ 22px at 56px/h, and a zero-length or `kind='assignment'` item is classified as a due item, not a grid item.
- AC-2.5 Given an all-day or multi-day event, then it lands in the all-day row of every day it spans and never in the grid; given an event 23:00–01:00 ET, then it appears on both days clipped at midnight with a continuation flag.
- AC-2.6 Given 2026-03-08 and 2026-11-01 (DST days, ET), when an event at 09:00 ET is placed, then its top equals 9 hours × hour height.
- AC-2.7 Given the same invite (title, start, end) synced from two Google accounts, when loaded by loadCalendarItems, then it is returned once with both calendars listed; items carry source, calendar id/name, kind, url and location when stored, scoped to the user.
Tests: tests/core/calendar-layout.test.ts, tests/core/calendar.test.ts
TDD: required
Verifier: independent
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-layout.test.ts tests/core/calendar.test.ts
Deps: none
Owns: src/components/calendar/layout.ts, src/components/calendar/data.ts, src/components/calendar/format.ts, tests/core/calendar-layout.test.ts, tests/core/calendar.test.ts
Status: todo

### 3. To-do root cause and empty state — status: done
branch: ui-cal-s3  batch: 1  commits: RED 8cbd53d → 8bc6abd; retry RED abd541d → d8e75f2 (locked; reviewer + simplicity ran; 879 tests pass) — verifier VERDICT PASS at d8e75f2
ROOT-CAUSE (PR): the deterministic planner fallback, used whenever the agent fails, created sessions but no to-do rows; the to-do page then dropped session groups with zero to-dos, so planned sessions vanished; getTodayView also returned skipped sessions. Fix: fallback writes a linked to-do per session (any day); sessions with no to-dos show with "Add a to-do"; moved shown, skipped hidden; empty state offers "Run planner now".
Finish cleanup: drop the unused `now` param of applyDeterministic and its caller (src/lib/planner/index.ts:85); fallback explainer (apply.ts:157) should not say "work on this now" for future sessions.
Goal: today's to-dos show for planned sessions (D8); root cause written up for the PR.
Files: src/lib/planner/apply.ts (fallback writes a todo per session, nothing else), src/lib/todos/index.ts (getTodayView: skip skipped/moved sessions, keep sessions with zero todos, add Canvas assignments due today ET), src/components/todo/helpers.ts, todo-view.tsx, group-header.tsx, quick-add.tsx (per-session add, "Due today" group, empty state), src/app/(app)/todo/page.tsx; tests/goals/todos-today.test.ts (new), tests/planner/todo-fallback.test.ts (new), tests/goals/todo-ui.test.tsx (update the empty-group assertion that encoded the bug).
Accept:
- AC-3.1 Given the deterministic fallback plans 2 sessions for today, when it applies, then 2 todo rows exist linked to those sessions (failing test first reproduces 0).
- AC-3.2 Given a today session with zero todos, when /todo renders, then the session group shows with an "Add a to-do" control for it; skipped and moved sessions do not show.
- AC-3.3 Given sessions starting at 00:30 ET and 23:30 ET today and one at 00:30 ET tomorrow (stored in UTC), when getTodayView runs, then exactly the two today sessions are returned with their todos.
- AC-3.4 Given no sessions, no todos and no due items today, when /todo renders, then the empty state shows "Run planner now" and "Add a to-do".
- AC-3.5 Given the change, then the report's FINDINGS include a 3-line root-cause summary for the PR body.
Tests: tests/goals/todos-today.test.ts, tests/planner/todo-fallback.test.ts, tests/goals/todo-ui.test.tsx
TDD: required
Verifier: independent
Verify: npm run typecheck && npm run lint && npx vitest run tests/goals tests/planner/todo-fallback.test.ts tests/planner/run.test.ts
Deps: none
Owns: src/lib/planner/apply.ts, src/lib/todos/**, src/components/todo/**, src/app/(app)/todo/**, tests/goals/todos-today.test.ts, tests/planner/todo-fallback.test.ts, tests/goals/todo-ui.test.tsx
Status: todo

### 4. Week grid rendering and event detail — status: done
batch: 2 (runs in the supervisor checkout). Owns also layout.ts for the "+N more" placement fix (step 2 is done).
commit: RED d06c6a8 → 99b6524 (test helper fix 087bf3a only: ET→UTC helper produced invalid ISO for h ≥ 19; assertions unchanged, locked since 087bf3a — accepted). verify.sh pass (916 tests); reviewer + simplicity + design-auditor (static) ran; Playwright: no chip overlap, dialog opens, Esc returns focus at 1440 and 390.
API: `TimeGrid({items, dates: string[], today, now?: Date})` in time-grid.tsx; `EventChipButton`, `MoreButton` in event-detail.tsx; tone.ts palette.
Leftovers: "+N more" right-gutter fix not re-checked in browser (step 6); phone week shows ~3 of 7 columns with inner scroll (OK: phone default is Day); unused percent fields kept (step 2 locked tests assert them).
Goal: render the new layout legibly and make every item clickable (D2–D5, D7).
Files: src/components/calendar/week-grid.tsx, item-chip.tsx, calendar-view.tsx, month-grid.tsx (chips become buttons that open detail; the day number stays a link), new src/components/calendar/event-detail.tsx, new src/components/calendar/time-grid.tsx (shared by Week and Day), src/app/(app)/calendar/page.tsx; tests/core/calendar-ui.test.tsx (new).
Accept:
- AC-4.1 Given a rendered week, when an event chip is clicked or focused and Enter is pressed, then a detail dialog shows title, ET time range, calendar/source and link; Esc closes it and focus returns to the chip.
- AC-4.2 Every timed, all-day, due and "+N more" item is a focusable button with an accessible name (title + time); "+N more" opens a list of the hidden items, each opening its detail.
- AC-4.3 Chips show title first, time second, single-line ellipsis when short (< 40px), and use the source colour with legible text in light and dark.
- AC-4.4 The grid uses 56px/h at ≥ md and 48px/h below, scrolls inside the view, and opens scrolled to 7:00 (or now − 1h on today after 8:00).
- AC-4.5 Zero-length/assignment items show in a Due strip; all-day items in the all-day row.
Tests: tests/core/calendar-ui.test.tsx
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-ui.test.tsx tests/core/calendar-layout.test.ts tests/core/calendar.test.ts
Deps: 2
Owns: src/components/calendar/** (except layout.ts, data.ts, format.ts), src/app/(app)/calendar/**, tests/core/calendar-ui.test.tsx
Status: todo

### 5. First-class Day view — status: done
batch: 3 (supervisor checkout). commit: RED b74e2fc → cfafb79 (locked; reviewer + simplicity + design-auditor ran; verify.sh pass, 938 tests). Browser: panel beside at 1440, stacked at 390 (scrollWidth 390), bare /calendar → Day at 390, Week at 1440; toggle persists; empty day shows "Run planner now".
API: `getSessionsWithTodos(db, userId, dayISO)` → DaySession[]. Phone redirect: default-view-redirect.tsx; page `max-md:invisible` only on bare /calendar until redirect (accepted).
Leftovers → step 6: reader filters all sessions in JS (use an ET-day range in SQL); day-sessions-panel `doneOverride` never cleared after refresh; panel load-error state. Skipped nice-to-have: click a panel session to scroll the timeline.
Goal: Day view per D9.
Files: src/components/calendar/day-view.tsx (new), day-sessions-panel.tsx (new), calendar-view.tsx (tabs Day/Week/Month/Year, prev/next/today by day, phone default redirect), week-grid.tsx (header click → Day), src/app/(app)/calendar/page.tsx (load the day's sessions with their todos), src/lib/todos/index.ts (a `getSessionsWithTodos(userId, dayISO)` reader, reusing existing query code); tests/core/calendar-day.test.tsx (new).
Accept:
- AC-5.1 Given `?view=day&date=2026-11-12`, when rendered, then the timeline shows that day's events with the Week engine and chips (clickable as in AC-4.1), and the panel lists that day's sessions in time order, each with its to-dos; toggling a to-do marks it done (same API as /todo).
- AC-5.2 Prev / Next move one day, Today returns to today ET; the URL `date` updates.
- AC-5.3 Given a phone viewport (< 768px) and no `view` param, when /calendar loads, then it shows Day; at desktop with no param it shows Week; an explicit `view` param always wins.
- AC-5.4 At ≥ lg the panel sits beside the timeline; on phone it stacks with the timeline first and no horizontal scroll at 390px.
- AC-5.5 Given a day with no sessions, the panel shows an empty state with "Run planner now".
Tests: tests/core/calendar-day.test.tsx
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/core/calendar-day.test.tsx tests/core/calendar-ui.test.tsx tests/goals
Deps: 3, 4
Owns: src/components/calendar/**, src/app/(app)/calendar/**, src/lib/todos/index.ts, tests/core/calendar-day.test.tsx
Status: todo

### 6. Browser check and "after" screenshots — status: done
batch: 4 (supervisor checkout). Owns also src/lib/todos/index.ts for the step 5 leftovers.
commit: RED 38c801d → 8978b3b (locked; reviewer + simplicity + design-auditor ran; verify.sh pass, 946 tests). AC-6.1: week 54 boxes, day 20 boxes at 1440 and 390 → 0 intersections, 0 unreadable; 20/20 clicks on 2026-11-12 open detail, 0 blocked (before a per-lane min width fix 7/15 chips had 0–13px text). AC-6.2: /todo 5 sessions, empty one shows "Add a to-do". AC-6.3: contrast fixes (chip time 3.81→6.6:1, year days 2.82→5.69:1), targets ≥24px. App is dark-only (globals.css:6), so no light check. AC-6.4: 8 after-*.png.
Supervisor look: on phone Day view the 3 stacked stat cards push the timeline below the fold → Finish compacts them.
Goal: prove it in a real browser on the busy-week fixture at both widths.
Files: docs/screenshots/ui-calendar-todo/after-{week,day,detail,todo}-{desktop,phone}.png; fixes only inside step 4/5 Owns if the check finds a defect.
Accept:
- AC-6.1 With the seeded busy week at 1440x900 and 390x844: no two event chips' boxes intersect in the time grid (checked by script over getBoundingClientRect), every chip's text is ≥ 1 line visible, and clicking every chip in one busy day opens its detail (no blocked clicks).
- AC-6.2 /todo shows today's sessions with their to-dos, including a session with no to-dos yet.
- AC-6.3 kit-design:design-auditor finds no blocker (a11y, contrast in light and dark, focus states).
- AC-6.4 after-*.png files exist for week, day, detail and todo at both widths.
Tests: none
TDD: exempt (browser verification and screenshots)
Verifier: standard
Verify: scripts/verify.sh && ls docs/screenshots/ui-calendar-todo/after-*
Deps: 1, 5
Owns: docs/screenshots/ui-calendar-todo/**, src/components/calendar/**, src/components/todo/**
Status: todo

## Batches
- Batch 1: steps 1, 2, 3 (disjoint Owns) — parallel, worktrees.
- Batch 2: step 4. Batch 3: step 5. Batch 4: step 6.

## Decisions log
- Brief commit 48535ed was not on origin/main; cherry-picked onto sup-ui-calendar-todo (6fb2c6c).
- inbox 2026-11-12T16:44:47Z: SCOPE+ Day view → step 5 and D9 (inside the brief's Owns).
- inbox 2026-11-12T16:48:44Z: Canvas/email/maintenance to-dos deferred to planner-judgment → D8(c) dropped, AC-3.3 now covers the ET boundary only; group shape stays source-agnostic. Canvas items still show on the calendar (Due strip, step 2/4).
- Step 3 needs-decision 1: status 'moved' = live session rescheduled by the agent (apply.ts:69 UPDATE sets new start/end). Decision: show moved sessions at their new time; hide only 'skipped'. AC-3.2 test changes → new red phase.
- Step 3 needs-decision 2: fallback wrote todos only for today's sessions. Decision: write one todo per session it creates, any day, so week plans have to-dos when the day arrives; session-linked todos must only appear on their session's day (never as "unscheduled" today).
- Step 3: local planner-run-button.tsx ("Run planner now") accepted instead of editing shell/run-now-button.tsx (outside Owns). planner/index.ts one-line `now` pass accepted (src/lib/planner/** minimal fix).
- Batch 1 started (steps 1, 2, 3 in worktrees).
- Batch 1 merged at 3f8ad93 (no conflicts, verify.sh pass, 901 tests). Step branches ui-cal-s1/s2/s3 are merged but the hook blocks deleting them: the owner deletes them.
- inbox 2026-11-12T17:07:24Z: SCOPE+ calendar data.ts must hide skipped planned_sessions; per-calendar colours must be visibly distinct (owner sees all events the same grey) → Finish pass (inside Owns).
- Pre-push verify once failed on a flaky focus test outside this part ("No blocked hours yet" settings test); full rerun 946/946 pass; push succeeded on retry. Follow-up for the owner, not fixed here.
- Finish pass 1 at 6988e51 (RED 0bb4bf2): skipped sessions hidden on calendar, 8-hue palette, phone stats one row, `now` param removed, explainer "part of your plan for <weekday>". verify.sh pass (953). Browser: 70/70 week, 24/24 day chips click through at 1440 and 390, 0 intersections. Reviewer/simplicity: no blockers.
- Finish pass 2: colours assigned by stable per-user calendar order (hash collided); dedupe only across accounts, never within one calendar. Remaining minors left for later (PR lists them): skipped sessions' to-dos vanish from /todo; per-session "Add a to-do" only when empty; planner-run-button duplicates shell run-now-button; Due count not in aria-label; replanned sessions may leave stale loose to-dos; dead percent layout fields kept for locked tests.
- Finish pass 2 done at fb19bc4 (RED 3daf793; post-red edit = lint-only types, accepted). Merged origin/main (auth-simplify #16, agent #22) cleanly; seed updated for no-2FA sessions (8184707); verify.sh pass (941 tests); seeded dev login works.
- Step 4 also gets layout.ts: place the "+N more" entry at the first hidden item's top, not the cluster start. Usage at start: 5h 16%, weekly 56%.
