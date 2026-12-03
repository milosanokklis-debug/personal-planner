# Work Mode redesign: build notes (round 2 C, "Lane signal, split rail")

## What was built
- `src/app/globals.css`: the `--wm-*` values from §3a in the first `:root` (new alpha, scrim and motion tokens as
  literals); the `@theme inline` lane, scrim and font entries (§3c); one Work Mode block between `.ops-dark` and
  `.wm-scroll,` with the motion gate, lane aliases, rail items, taps, pulse, grid, brackets, breathe, entry keyframes
  and the focus glow. Colours only through `var(--wm-*)`. The global `prefers-reduced-motion` block is untouched.
- `src/app/(work-mode)/ops/work-mode/layout.tsx`: Archivo and Martian Mono via `next/font/google` (wdth axis), applied
  as variables with `wm-root font-wm-sans`. The root layout is unchanged.
- `src/components/work-mode/motion-toggle.tsx` (new): `useWmMotion` (useSyncExternalStore; server snapshot "off";
  no `matchMedia` means "on"), `useEnter`, `MotionToggle` (`role="switch"`, name "Motion"), `MotionScope`.
- `shell.tsx`: the frame attributes, the 56 px icon rail + 224 px list column (264 in the drawer), signal rail, pulse,
  taps, grid layer, the scrim token, the phone top bar. Every name, role, href and test id kept.
- `bits.tsx`: the seven drawn SVG status marks; `BUTTON`, `BUTTON_PRIMARY`, `INPUT`, labels and the Drive field per §4.
- Every pane (dashboard, console, transcript/composer, job, job chat, repo, new job, usage panels), `loading.tsx`
  (frame skeleton in a `MotionScope`), and the two page error lines restyled per §4/§5d. `wm-enter` on top-level
  panels when the pane mounts with motion on.
- `src/components/ops/stat-tiles.tsx`: optional `variant?: "ops" | "wm"`; the default renders today's classes.
- Manifest: `status-marks` and `cyber-css` set to `picked` with `used_in`.

## Deviations from the spec
1. **Word spacing.** Archivo's space glyph is narrow and closes up at 75% width ("Openjobs", "Newjob" in the first
   shots). Added `word-spacing: 0.06em` on `.wm-root`, `0.12em` on `.font-stretch-75%` and `normal` on Martian.
2. **Rail item padding** is `px-0.5` (51 px inside), and the Dashboard label is at `font-stretch: 70%` as §5b asks:
   at 75% it measured 49 px against 47 px inside with `px-1`.
3. **List scrollbar on the left.** With classic scrollbars (Chromium with `--hide-scrollbars` removed) the 10 px
   scrollbar sat between the taps and the signal rail (tap right edge 270, rail at 279). The list `nav` is
   `direction: rtl` with its children `ltr`, so the scrollbar moves to the column's left edge and the taps meet the
   rail (tap right 280, rail 279-280).
4. **Focus glow** is one rule (`.wm-root :focus-visible { box-shadow }`) plus `.wm-composer:focus-within`; the 2 px
   blue outline stays in each control's classes. The composer textarea opts out (`data-wm-bare`) since its form shows
   the ring.
5. **Running marks breathe** via `wm-breathe` on the `StatusDot` span, so a running dot pulses wherever it appears.
6. The read-only composer is `opacity-60` on the form (as §5d); the embedded console does not animate its own
   transcript (it enters with the dashboard's console wrapper, panel 5).
7. **Shots location.** §11 names `docs/screenshots/work-mode-redesign/`; the handoff limits shots to
   `docs/work-mode-design/shots/` (git-excluded), so the self-check shots are in `shots/self/`.

## §11 measurements (Chromium via Playwright, dev server, mock hub)
| What | Result |
|---|---|
| "Dashboard" rail label | 48 px at 70% in a 51 px content box (56 px item, `px-0.5`, 1 px border): fits |
| Martian 75% at 12.5 px | 8.0 px per character |
| Slug characters in view, 224 px column | 18 with a question count, about 20 without (spec estimate 26/22: Martian is wider than estimated) |
| Slug characters in view, 264 px drawer | 22 with a count |
| Repo rows in view, 1440 × 900 | 31.6 (26 px row + 1 px gap; target about 33) |
| Repo rows in view, 390 × 844 drawer | 23.9 (32 px row + 1 px gap; target about 25) |
| Tap meets the signal rail, classic scrollbars | yes after deviation 3 (row right 280, rail 279 to 280) |
| Rail item heights | Calendar 40, items 44, lane words 32 (desktop); 52 and 40 in the drawer |
| `@font-face` width axis | `font-stretch: 62% 125%` (Archivo) and `75% 112.5%` (Martian) are generated, so `font-stretch` works without `font-variation-settings` |
| `/calendar` before and after | byte-identical PNGs at 1440 and 390 |
| `/ops/jobs` | differs only by the darker `--wm-*` values (no fonts, no effects) |
| shoot.mjs, every Work Mode page at 1440 and 390 | 0 console errors, 0 exceptions, 0 external requests, no overflow, no unloaded fonts |

## Existing tests edited
None. Every existing test passes unchanged; the red tests from 93bb35b pass unedited.

## Checks
- `npm run lint`: 0 errors (108 pre-existing warnings in tests outside Work Mode).
- `npm run typecheck`: pass.
- `npm test`: 2958 of 2959 pass; the one failure is `AC-8.5` in the lab suite, a 5 s timeout under full-suite load
  that passes when run alone (unrelated to this change). `npm run e2e` left to the Builder.

## Next
- Measure rows and slugs against a real hub with many repos; consider 70% width for list slugs if 18 characters is
  too few.
- Check the rail pulse on a lane with a running repo (the mock has none in a running repo status at the moment of
  the shots; covered by the jsdom `data-wm-live` test).

## Fix pass 1 (critique r1, 69/100)
1. **One indicator per rail column.** `aria-pressed` Repos/Jobs lost the fill and the `::before` bar: the icon is
   `--wm-lane`, the label `--wm-text`. Fill and bar stay on `aria-current` rail links and the active lane word.
   DESIGN.md §5b's states table now has separate rows for the active page and the pressed view toggle, matching §2.2.
2. **Usage layout.** "Claude usage per PC" is its own full-width row above a 2-column grid (`items-start`) of Token
   use, Agents and Pull requests, so no panel stretches to its neighbour's height.
3. **Composer at 390.** The tool row (attach, mic, send) sits behind a 1 px `--wm-border` rule with `py-2`; below `md`
   the textarea is `min-h-28` (four 24 px lines), so the 4-line placeholder no longer runs into the buttons. Desktop
   height is unchanged (`md:min-h-0`). Applies to the console and the Qualifier chat (shared `Composer`).
4. **Signal rail.** `--wm-*-rail` 0.7 to 0.9 (blue 5.94:1, green 8.26:1 over frame), `--wm-*-tick` 0.35 to 0.55; the
   rail span gets a static `shadow-[0_0_4px_var(--wm-glow)]`; the repo row's question count moved to `mr-3`.
   `contrast.test.ts` passes; DESIGN.md §1, §3a, §3e, §5b, §6 and §7b updated to the new alphas.
5. **Alignment.** The console foot (status line and composer) is wrapped in `max-w-[960px]`, as the transcript entries.
   New job: the repo input is in the same flex row as the other fields with a 40 px `aria-hidden` spacer; measured,
   all three fields now end at x 880 at 1440 (the critique's 32 px was the mic button alone; the mic group is 40 px
   with its interim-text gap).
- Deviation: where the browser has no Web Speech the mic buttons render nothing, so Title and Description widen by
  48 px while the repo row keeps its spacer; accepted (Chromium, the target, has Web Speech).
- Checks: `npm run lint` 0 errors (108 pre-existing warnings), `npm run typecheck` pass,
  `npx vitest run tests/work-mode tests/ops` 635/635. shoot.mjs on the five pages at 1440 and 390: 0 console errors,
  0 external requests, no overflow, fonts loaded.

## Fix pass 2 (critique r2, 69/100)
1. **Signal rail and taps.** `--wm-blue-tick` / `--wm-green-tick` 0.55 to 0.8 (4.86:1 and 6.65:1 over `wm-frame`);
   idle tap 6 × 1 to 8 × 1; active tap 10 × 2 to 12 × 2; the rail's static glow is now
   `0 0 4px var(--wm-glow), 0 0 10px var(--wm-glow)`. Rail width, rail alpha (.90) and the pulse are unchanged.
   DESIGN.md §1, §3a, §3e (contrast note), the sidebar wireframe, §6, §7b and §9 (whose provenance row still said
   rail .70, tick .35) now give the current values.
2. **Usage grid.** The Token use / Agents / Pull requests grid is `grid-cols-12`: Token use `lg:col-span-7`, Agents
   `lg:col-span-5` (edges meet the Needs you / Repos overview split), Pull requests `col-span-12`. `Panel` takes an
   optional `className` for the span. §5d wireframe and usage bullets updated.
3. **Repos overview rows.** Line 2, indented 18 px to the slug, is one wrapping flex row with 6 px gaps: the amber
   open-question chip first, then the by-state chips. The state list stays a `ul` with its aria-label but is
   `display: contents` so its chips flow in the same row; it carries an explicit `role="list"` so the list role
   survives in browsers that drop it on `contents`/unstyled lists. The wrapper is a `div` (a `ul` cannot sit in a
   `span`), and the amber chip gets a transparent 1 px border so it is the same height as the bordered state chips.
4. **New job header.** `NewJobForm` renders the shared page header (`min-h-12 md:min-h-14`, `px-4 md:px-6`,
   `border-b border-wm-border`, `bg-wm-panel`) with the h1, then the form (`py-6`, 24 px below). The h1 keeps
   `id="new-job-title"`, so the form's `aria-labelledby` is unchanged.
5. **Meter fill.** The normal window tone renders `bg-wm-lane` (blue on Work, green on Personal); amber and red and
   their thresholds are unchanged (`windowTone` untouched).
6. **Agents rows.** The role name is Archivo 100% width 500 13 `--wm-text`; the job link Archivo 100% 400 13
   `text-wm-blue`, underlined `decoration-wm-blue/50`. The rows' Martian meta is unchanged. Before, both inherited
   the row's Martian 87.5% width.
- KEEP items untouched: lane recolouring on the frame, the bracketed 4 × 2 stat strip and its phone version, the
  Martian/Archivo split.
- Checks: `npm run lint` 0 errors (108 pre-existing warnings), `npm run typecheck` pass,
  `npx vitest run tests/work-mode tests/ops` 635/635. shoot.mjs on the four pages at 1440 and 390: 0 console errors,
  0 external requests, no overflow, fonts loaded. The main pane scrolls inside its own container, so shoot.mjs takes
  one stop; the lower dashboard was shot with a scratch script that scrolls the pane (work folder, not shipped).

## Dashboard "Ledger" (dashboard-directions.md), fix pass 1 (critique r1, 57/100)
1. **Two column stacks.** New `Columns` and `LeadPlates` (`src/components/work-mode/columns.tsx`). From `@4xl` the left
   stack (col-span 7) is Needs you, Repos overview, Token use, Pull requests; the right (col-span 5) Jobs over time,
   Jobs by state, Builder slots, Claude usage per PC, Agents. `DashboardPane` takes the usage panels as a `usage` prop
   (page.tsx updated) and hands its four plates to them through `LeadPlates`; `UsagePanels` alone (tests) renders its
   own two stacks. Below `@4xl` the column wrappers are `display: contents` and `order-1..9` keep the phone order.
   The columns root is `min-w-0`, or the KPI strip widened to 452 px at 390. `GRID`/`LEFT`/`RIGHT` left `dash.ts`.
2. **No document scroll.** The pane scroller is `relative h-full overflow-y-auto`; shoot.mjs report heights are now
   900 at 1440 and 844 at 390 (were 1410 and 2754).
3. **Cost per day.** New `DayBars` (charts.tsx), HTML bars: max(14, days) slots, bar 60% of slot capped at 16 px,
   64 high, `max $x` above, first day and "today" below, past days spark and today lane. `TrendChart` lost its
   `axis` prop (its only `axis={false}` caller was this chart).
4. **KPI cells.** `Sparkline` gains `r` and `fluid` (ResizeObserver sets the viewBox width to the cell width, the
   circle stays round); KPI cells use `r={3} fluid`. `StatTile` wm: `min-h-[100px]`, hint `line-clamp-2`. The ops
   variant is unchanged.
5. **Needs you rows.** `li` is a 3-column grid; at `@lg` the title (`min-w-[9rem]`, truncate) and the repo-and-chips
   group share one wrapping flex row, so the chips drop to a second 24 px line at the 18 px indent instead of
   squeezing the title. Below `@lg` the action sits in row 1 only and repo plus chips span row 2.
6. **Builder slots.** The slot-row svg (same role and label) moved into the title bar, left of "N of M PCs busy"; the
   body is the per-PC rows and the caption.
- Spec amended: §1 construction (fluid KPI sparkline, 6 px dot), §5a scroller, §5b column stacks (replaces the
  `items-start` rule), §5d.1 tile values, §5d.5 bar geometry (replaces "60% of the slot, 2 px max gap"), §5d.6, §5d.7,
  §5d.9, §5e `DayBars`.
- Checks: `npm run lint` 0 errors (108 pre-existing warnings), `npm run typecheck` pass,
  `npx vitest run tests/work-mode tests/ops` 673/673. shoot.mjs, both lanes at 1440 and 390: 0 console errors,
  0 external requests, no overflow, Archivo and Martian Mono loaded.
- Next: the Pull requests and Jobs over time `TrendChart` bars still stretch with the plate (about 26 px wide at
  1440); `DayBars`-style HTML bars would cap them too.

## Dashboard "Ledger" (dashboard-directions.md), fix pass 2 (critique r2, 67/100)
1. **KPI hints.** `StatTile` wm hint is `line-clamp-2 min-h-8`, so all eight figures and dots share one y at 1440.
   The ops variant is byte-identical.
2. **Layout.** `Columns` gains an `after` slot (`@4xl:col-span-12`, `display: contents` below `@4xl`); Token use
   renders there, full width below both stacks and above the console. Left stack: Needs you, Repos overview,
   Builder slots, Pull requests; right: Jobs over time, Jobs by state, Claude usage per PC, Agents. Deviation: the
   critique put Builder slots on the right, which left the personal lane's stacks 274 px apart (its Needs you is
   empty); on the left, the measured bottoms are 93 px apart (work) and 45 px (personal) at 1440, 1920 and 2560.
   The phone order is unchanged (`order-1..9`, which also order the plates inside each stack).
3. **TrendChart.** Bars and stacks are HTML in equal day slots, `w-3/5 max-w-4` as in `DayBars`; the line is an
   `aria-hidden` svg over them with a 3.25 `--wm-dash-raised` halo under the 1.25 muted stroke. New `ticks` prop:
   a 2 px muted mark per day at the value (none at 0); Pull requests draws Merged as ticks, legend mark `LegendTick`.
   The labelled `role="img"` is now the slot box, so each chart still has exactly one named image.
4. **Chip overload.** Needs you rows are a fixed 56 px two-line grid at all widths: mark, truncating title, action;
   line 2 at the 18 px indent with the repo, the first reason as the only chip and the rest as subtle mono spans
   joined ", ". Deviation: a first reason of HELPMEE stays red dim (matching the red Help action) rather than amber.
   Repos overview: the by-state list keeps `li > label + count` but reads as one muted mono line with CSS `::after`
   "·" separators (trailing, so a wrapped line never starts with one); only the open-question chip remains.
5. **Token tables at 390.** Cache read and Cache write are `hidden @lg:table-cell`; cells are `px-1.5`, `px-2` from
   `@lg` (also in the Per repo table, which shares TH/TD). Cost fits at 390.
6. **Repos overview below `@lg`.** Line 1 is mark, slug, sparkline; line 2 starts with the untruncated counts span,
   then the chip and the state counts, wrapping. One counts span serves both layouts (`@lg:contents` wrapper).
- Spec amended: §5b wireframe, stacks and fold, §5c, §5d.1 hint, §5d.4, §5d.5 tables, §5d.7, §5d.8, §5e
  `TrendChart`, §6 bars row.
- Checks: `npm run lint` 0 errors (108 pre-existing warnings), `npm run typecheck` pass,
  `npx vitest run tests/work-mode tests/ops` 673/673. shoot.mjs at 390, 900, 1100, 1440, 1920 and 2560, both lanes:
  0 console errors, 0 external requests, no horizontal overflow, page height = viewport.
- Next: at 2560 the 7-column plates are about 1280 px wide, so Needs you actions and repo sparklines sit far from
  their titles; a max line measure inside those rows would tighten them.
