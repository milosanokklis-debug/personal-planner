# Work Mode dashboard, "Ledger": design spec

This file is the DESIGN.md for the dashboard redesign job. It covers **only the dashboard pane**
(`/ops/work-mode?lane=…`: `dashboard-pane.tsx`, `usage-panels.tsx`, the new `charts.tsx`, the `wm` variant of
`StatTile`). The frame, the icon rail, the projects sidebar (`shell.tsx`), the console pane (`console-pane.tsx`,
`transcript.tsx`), the fonts and the motion toggle are as `docs/work-mode-design/DESIGN.md` and `BUILD-NOTES.md`
describe them, and this job does not change them.

## 0. Brief, pick and reference role

**What we make.** We are restyling the dashboard pane of one lane. It should read as a dense, quiet ledger, where each
headline number carries its own 14-day line. Nine parts must show, and each one shows only the current lane:
1. KPI strip
2. Jobs over time
3. Jobs by state
4. Repo activity
5. Cost and tokens trend
6. Builder slots in use
7. Needs-you list
8. PR activity
9. The embedded console (`children`)

**The pick.** Direction **A, "Ledger"**, from round 1. The owner wrote in the lane console: *"I want to pick direction A."*
The owner added no further note.

**Lineage.** This job retries job `1d2b69d0`. Job `1d2b69d0` produced the three round-1 directions (issue #124, section
"A: Ledger"). Its frames are at commit `2c63a4f` on `ops/1d2b69d0-ea02-4aa4-a405-f9c9054804f4-directions`:
`r1/r1-a-frame.png` at 1440 and `r1/r1-a-phone.png` at 390. The before shots are on
`ops/1d2b69d0-ea02-4aa4-a405-f9c9054804f4` at commit 9459e91 (`docs/screenshots/dashboard-redesign/before-*.png`).

**Directions not taken:**
- **B, "Two rooms":** charts in a left column, and needs-you as a pinned inbox column on the right. The ground is warm
  charcoal (#0E0E0D) with one baked-clay accent (#D99E78) and 12 px corners. Calm, the inbox first.
- **C, "Shared clock":** small multiples on one shared 14-day axis. Hovering, focusing or tapping a day lights that day
  in every tile, and each headline figure switches to that day's value.

**Reference role.** No reference site was captured for this job. Brief A already abstracts the feel it wants: a quiet,
dense, neutral console. The banned-terms file `<work>/refs/none/banned-terms` is empty on purpose, because the app
legitimately names Claude in its copy ("Claude usage per PC").

**Frame vs handoff (the handoff wins on data).** The frame text is placeholder. Where the frames and the handoff differ,
this spec follows the handoff:

| Frame or brief shows | This spec does | Why |
|---|---|---|
| A filter list ("All Work, Active, Review…", repos, labels) left of the pane | Nothing. The projects sidebar is unchanged | The rail and sidebar are out of scope |
| Zero-padded figures ("0007", "002.4d") | Plain figures as the data formats them ("7", "1h 30m", "50%") | Padding is costume and invents precision |
| KPI words blocked, merged, closed, cycle time, throughput | Open jobs, Needs you, Running, Review, Done 7d, PRs 7d, PR pass rate, Build time | Those are the series that exist (§8); the labels are test-bound |
| "Recent work" table with a trend line per job | No per-job lines. Agents keeps its running and recent runs | There is no per-job series |
| "Active slots" with 4 slots per machine | One square per PC: busy or idle | There is no slot-capacity data |
| "Activity (14 days)": two lines with a 0/30/60 axis | Jobs over time: an open-jobs line over done and failed bars, labelled only with the max at the top | Same school, honest units |
| A by-state bar in open, in progress, review, blocked | One bar of today's `byState`, the states written in words | It uses the data's own states |
| Coloured squares as row marks | The existing drawn `StatusDot` marks | Colour is never the only cue (existing rule) |
| Brief: main pane 1160 beside a 280 px sidebar | Main pane 1064 (1440 − 56 rail − 320 `--wm-sidebar-w`) | The sidebar widened in #128 |
| Brief: "updated 6:59 pm" in the header | Dropped | The data carries no timestamp, and we invent none |
| Brief: a "Cost" KPI cell | Cost stays in Token use | Cost comes from a different source with a different poll (`LaneUsage`) |
| Brief: the value written beside each line's last point | Not in the KPI cells | The figure sits right above the line, and a second "4" in the tile breaks the tile tests |
| Brief: a hidden table for every chart | Hidden tables only for the three larger charts. Sparklines name their numbers in `aria-label` | Hidden cells inside a tile duplicate its figure |
| Brief: the console slot gets a hairline frame and a 40 px title bar | The console renders exactly as `ConsolePane` does today, with no wrapper chrome | `console-pane.tsx` is not touched, and a frame around it would be card-in-card |
| Brief: `--wm-dash-spark` #5A5A58 | #6A6A67 | #5A5A58 is 2.71:1 on the raised plate, which fails 3:1 for graphics |
| Brief: h1 at 14 px | h1 at 16 px | A page title one step above the plate titles |

## 1. Signature move

**Every figure sits on its own grey 14-day line. Only today's point is lit, in the lane colour, so the strip reads as
one row of "now" dots.**

**Why.** The owner reads the dashboard to check status. A figure with its own trend answers "is this normal?" without
opening a chart. When only today is lit, the page stays quiet, and the lane colour (blue for work, green for personal)
appears in exactly one role.

**Construction** (`Sparkline` in `src/components/work-mode/charts.tsx`):
- The element is an `<svg role="img" aria-label=…>`. In repo rows it is 64 × 14, fixed pixel size and
  `viewBox="0 0 W H"`. In KPI cells it is `fluid`: `width="100%"`, 16 high, and a ResizeObserver sets W to the
  measured cell content width (about 103 px at 1440, about 154 px at 390; 96 before the first measure), so the
  viewBox matches the box and the dot stays round. (Critique r1: fixed 96 px was under-scaled.)
- It plots 14 points. The x positions are `2 + i × (W − 4) / 13`, so a 2 px inset keeps the dot unclipped. For a series
  of n < 14 values, the points are spread over the same span.
- The y domain is `[0, max]` for counts and for the pass rate (0..1). For build time it is `[min, max]` of the non-null
  values. The y position is `H − 2 − (v − lo) / (hi − lo) × (H − 4)`.
- When `hi === lo`, or the series is empty, the result is a flat line: at `H − 2` when every value is 0 or the series
  is empty, otherwise at `H / 2`. A one-value series is also a flat line, from x 2 to x W − 2. No path may contain `NaN`
  or `Infinity`.
- `null` values break the line: the next non-null point starts a new `M`. If every value is null, draw a flat line at
  `H − 2` in `--wm-dash-line`.
- The body is one `<path>` with `fill="none"`, `stroke="var(--wm-dash-spark)"`, `stroke-width="1.25"`,
  `stroke-linejoin="round"` and `stroke-linecap="round"`.
- Today is a `<circle data-today r="2">` (4 px; `r="3"`, 6 px, in KPI cells, whose inset is then 3 px),
  `fill="var(--wm-lane)"`, at the last point. If today's value is null,
  the circle is drawn at the baseline with `fill="var(--wm-dash-subtle)"`, so it still carries `data-today`.
- There is no `<title>`, no `<text>` and no gridline inside a sparkline.
- The `aria-label` is `"<Label>, 14 days, oldest first: v1, v2, …, v14; today <v14>"`, with each value formatted the
  way the figure is ("50%", "1h 30m", "–" for null). Approximate series append `" (approx.)"`.

## 2. Supporting traits (ranked, testable)
1. **Hairline ledger.** Every plate has a 1 px `--wm-dash-line` border, a 6 px radius (`--wm-dash-radius`) and the
   `--wm-dash-raised` ground. Rows inside a plate are separated by 1 px `--wm-dash-line` rules. There are no shadows, and
   no plate sits inside another plate.
2. **Figures are mono.** Every number, slug, time and count is Martian Mono at `font-stretch: 87.5%` with
   `tabular-nums`. Every word is Archivo at `font-stretch: 100%`.
3. **Five type sizes in the pane:** 12, 13, 14, 16 (h1 only) and 20 (KPI figures only). Hierarchy comes from weight and
   colour, not size.
4. **Rows are 28 to 32 px.** List rows are 32, and table, legend, slot and meter rows are 28. A needs-you or repo row
   adds a second 24 px line only when it carries chips.
5. **State colour lives only in marks, chips and the by-state bar.** Every KPI figure is in `--wm-dash-text`, and
   amber, green, blue and red never colour a figure on the dashboard.
6. **A neutral graphite ground.** The pane ground is opaque `--wm-dash-ground`, so the lane grid layer does not show
   through. There are no corner brackets and no glow decor on the dashboard.
7. **A word next to every colour.** Each legend item is mark + word + count, and each slot square has its busy/idle
   word beside it.

## 3. Tokens

### 3a. Additions to the first `:root` in `src/app/globals.css`
Add these lines before that block's closing `}`, after `--wm-sidebar-w`. The block's closing brace ends the slice that
`contrast.test.ts` reads, so the tokens must sit inside it. Do not touch existing lines.
```css
  /* Dashboard "Ledger" (docs/work-mode-design/dashboard-directions.md §3) */
  --wm-dash-ground: #0b0c0e;  /* pane ground, header */
  --wm-dash-raised: #111215;  /* plates, KPI cells */
  --wm-dash-hover: #17181b;   /* chip ground, meter track, toggle well, button hover */
  --wm-dash-line: #1f2023;    /* 1px hairlines: plate edges, row rules, KPI cell dividers, chart baseline */
  --wm-dash-text: #ececea;   /* figures, titles, row names */
  --wm-dash-muted: #a6a6a3;   /* labels, legend words, secondary values, the open-jobs line */
  --wm-dash-subtle: #8e8e8b;  /* hints, captions, axis labels, empty states, idle segments */
  --wm-dash-spark: #6a6a67;   /* sparkline bodies, bars (graphic, 3:1+) */
  --wm-dash-radius: 6px;
  --wm-dur-draw: 400ms;
```

### 3b. `@theme inline` additions (utility names)
```css
  --color-wm-dash-ground: var(--wm-dash-ground);
  --color-wm-dash-raised: var(--wm-dash-raised);
  --color-wm-dash-hover: var(--wm-dash-hover);
  --color-wm-dash-line: var(--wm-dash-line);
  --color-wm-dash-text: var(--wm-dash-text);
  --color-wm-dash-muted: var(--wm-dash-muted);
  --color-wm-dash-subtle: var(--wm-dash-subtle);
  --color-wm-dash-spark: var(--wm-dash-spark);
  --radius-wm-dash: var(--wm-dash-radius);
```
These produce the utilities `bg-wm-dash-raised`, `border-wm-dash-line`, `rounded-wm-dash` and so on. Inside SVG,
colours are written as `var(--wm-dash-…)`, `var(--wm-lane)` or `var(--wm-red)`. There are no other literals.

**Lane.** Both lanes go only through the existing alias `--wm-lane`: #4F9BFF on work and #34D08A on personal, set by
`[data-wm-frame][data-wm-lane]`. Nothing on the dashboard names `--wm-blue` or `--wm-green` to mean "the lane".

**State tones** reuse the existing tokens, mapped from the `StatusDot` families:
- needs you: `--wm-amber`
- running: `--wm-green`
- review: `--wm-blue`
- failed or dead: `--wm-red`
- idle, done and cancelled: `--wm-dash-subtle`

### 3c. Contrast (computed, WCAG 2.x)

| Foreground | on ground #0B0C0E | on raised #111215 | on hover #17181B | Needs |
|---|---|---|---|---|
| `--wm-dash-text` | 16.5 | 15.8 | 15.0 | 4.5 |
| `--wm-dash-muted` | 8.0 | 7.7 | 7.3 | 4.5 |
| `--wm-dash-subtle` | 6.0 | 5.7 | 5.4 | 4.5 |
| `--wm-dash-spark` (graphic) | 3.6 | 3.5 | 3.3 | 3.0 |
| `--wm-blue` (work lane) | 7.0 | 6.7 | 6.3 | 4.5 (focus, active toggle text-adjacent) |
| `--wm-green` (personal lane) | 9.8 | 9.4 | 8.9 | 4.5 |
| `--wm-amber` | 10.7 | 10.3 | 9.7 | 4.5 |
| `--wm-red` | 7.4 | 7.0 | 6.7 | 4.5 |
| `--wm-dash-line` | 1.2 | 1.15 | n/a | none (decorative divider; plates are also separated by the ground) |

**Add these pairs to `tests/work-mode/contrast.test.ts`.** Only add; never relax an existing pair.
- `wm-dash-text`, `wm-dash-muted` and `wm-dash-subtle` on each of `wm-dash-ground`, `wm-dash-raised` and
  `wm-dash-hover`, at 4.5 or more.
- `wm-green`, `wm-amber`, `wm-red` and `wm-blue` on `wm-dash-raised`, at 4.5 or more.
- Each of those tones on its `-dim` tint over `wm-dash-raised` (the chips), at 4.5 or more.
- `wm-dash-spark` on `wm-dash-raised` and on `wm-dash-ground`, at 3.0 or more.

### 3d. Sizes, spacing, radii
| Thing | Value |
|---|---|
| Pane padding | 20 px from `md`, 16 px below |
| Gap between plates | 12 px, both directions |
| Plate | `rounded-wm-dash border border-wm-dash-line bg-wm-dash-raised`, `overflow-hidden` |
| Plate title bar | 36 px, `px-3`, `border-b border-wm-dash-line`. h2 on the left; controls or summary on the right |
| Plate body padding | 12 px (`p-3`) around charts, legends and captions. Lists run edge to edge, with rows at `px-3` |
| List row | 32 px (`min-h-8`), `px-3`, ruled `divide-y divide-wm-dash-line` |
| Table, legend, slot and meter row | 28 px (`min-h-7`) |
| Chip | 20 px high, `px-1.5`, 2 px radius (`rounded-tile`), Martian 12/16 |
| KPI cell | min 88 px high, `px-3 py-2.5`, 4 px gap between label, figure, line and hint |
| Pane header | 56 px from `md`, 48 px below. `px-5` / `px-4`, `border-b border-wm-dash-line`, `bg-wm-dash-ground` |
| Focus | Unchanged Work Mode focus: `focus-visible:outline-2 outline-wm-blue` plus the frame's existing `:focus-visible` halo. It appears instantly |
| z-layers | None new. The dashboard has no overlays |

## 4. Type

These are the repo's own fonts, already loaded in `src/app/(work-mode)/ops/work-mode/layout.tsx` through
`next/font/google`. Next downloads and self-hosts them at build time, so no font file is added and no font is fetched
at runtime.

| Family | Licence | Files | Role here |
|---|---|---|---|
| Archivo (variable, `wght` 100–900, `wdth` 62–125) | SIL OFL 1.1 | generated by `next/font` (`--wm-font-sans`) | every word: titles, labels, legend words, buttons, sentences. `font-stretch: 100%` |
| Martian Mono (variable, `wght` 100–800, `wdth` 75–112.5) | SIL OFL 1.1 | generated by `next/font` (`--wm-font-mono`) | every figure and machine value. `font-stretch: 87.5%`, `tabular-nums`, lower case as the data gives it |

**Scale (the whole pane):**

| Role | Size / line | Face | Colour | Used for |
|---|---|---|---|---|
| KPI figure | 20 / 24, 500 | Martian 87.5% | `--wm-dash-text` | the eight KPI values |
| Page title | 16 / 24, 600 | Archivo 100% | text; the lane word in `--wm-lane` | the h1 "work dashboard" |
| Plate title | 14 / 20, 600 | Archivo 100% | `--wm-dash-text` | every h2 on the dashboard and the usage panels |
| Row text | 13 / 18, 500 | Archivo 100% | `--wm-dash-text` | needs-you titles, role names, button labels (13, 500) |
| Label | 13 / 18, 400 | Archivo 100% | `--wm-dash-muted` | KPI labels, legend words, table heads |
| Mono value | 12 / 16, 400 | Martian 87.5% | text or muted | slugs, counts, times, table numbers, chip text, axis labels |
| Hint, caption | 12 / 16, 400 | Archivo 100% | `--wm-dash-subtle` | KPI hints, chart captions, "approx." notes, empty states |

Nothing is under 12 px (`readability.test.ts`). Nothing uses tracked capitals. Everything is in sentence case, as
§8 writes it.

**What changes from the earlier shared constants.** The dashboard stops using `H1` (22 px, 75%), `H2` (16 px, 75%)
and `BODY` (14.5 px) from `bits.tsx`. It defines its own class strings, `DASH_H1`, `DASH_H2`, `ROW` and `HINT`, inside
`dashboard-pane.tsx` and `usage-panels.tsx`, or a small shared `dash.ts` next to them. `bits.tsx` itself does not
change, because the other panes use it.

## 5. Layout

### 5a. Grid
- The scroll container is the existing `div.h-full.overflow-y-auto`, made `relative` so the absolutely positioned
  `sr-only` tables stay inside it (without it the document scrolled into a void). It gets `bg-wm-dash-ground` and
  holds the header and a content wrapper with the `@container` class. The document never scrolls: its scrollHeight
  equals the viewport height at 1440 and 390.
- Widths: at 1440 the main pane is 1440 − 56 − 320 = **1064 px**, and the content is 1024 px after 20 px padding (about
  1014 px with a classic 10 px scrollbar). At 390 the content is 358 px.
- Breakpoints are **container queries**, because the sidebar takes 376 px from `md` up:

| Container width | KPI columns | Body |
|---|---|---|
| < 512 px (`@lg`) | 2 | one column |
| 512 to 895 px | 4 | one column |
| ≥ 896 px (`@4xl`) | 8 | 12 columns with 12 px gutters (column ≈ 74 px at 1024). Left plates span 7 (592 px), right plates span 5 (420 px) |

- Every grid track uses `minmax(0, 1fr)`, and every plate is `min-w-0`, so long slugs and titles never widen the page.

### 5b. 1440 × 900 (desktop; DOM order equals reading order)
```
┌ header 56: [work] dashboard ─────────────────────────────────────────────────────────────┐
│ ┌ Lane statistics (12 cols) ──────────────────────────────────────────────────────────┐   │  88 + 24 caption
│ │Open jobs │Needs you │Running   │Review    │Done 7d   │PRs 7d    │PR pass r.│Build time│   │  8 cells × ~127 px,
│ │4         │2         │1         │1         │1         │2         │50%       │1h 30m    │   │  1px hairline dividers
│ │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │~~~~~~~~• │   │  fluid sparkline
│ │6 in lane │0 HELPMEE…│high 2 …  │high 1 …  │0 failed  │5 in 14 d │1 of 2 …  │median, a.│   │
│ └──────────────────────────────────────────────────────────────────────────────────────┘   │
│   caption: Lines show 14 days, today last. …                                                │
│ ┌ Needs you (cols 1-7) ───────────────────────┐ ┌ Jobs over time (cols 8-12) ───────────┐ │
│ │◆ Dark mode                 [Approve or reject]│ │ max 6                                 │ │  rows 56 (32 + 24)
│ │  acme/web [awaiting approval]                 │ │ ▁▃▁▂ bars + haloed line ─────•         │ │  chart 96
│ │◆ Add rate limiting                    [Answer]│ │ Nov 16                        today   │ │
│ │  acme/api [needs answers] question flag, 1 o… │ │ ─ Open 5  ■ Done 9  ■ Failed 1        │ │  legend 28
│ └─────────────────────────────────────────────┘ └───────────────────────────────────────┘ │
│ ┌ Repos overview (cols 1-7) ──────────────────┐ ┌ Jobs by state (cols 8-12) ────────────┐ │
│ │◐ acme/api  2 open · 3 jobs · Dec 2 …   ~~~• │ │ ▇▇▇▇▇▇▇▇▇▇▇▇|▇▇▇▇▇▇|▇▇▇▇ 12 px bar      │ │
│ │   [1 open question] needs answers 1 · building 2 │ ◆ needs answers          1            │ │  legend rows 28
│ │◐ acme/web  3 open · 3 jobs …           ~~~• │ │ ◐ building               2            │ │
│ └─────────────────────────────────────────────┘ └───────────────────────────────────────┘ │
│ ┌ Builder slots (cols 1-7)    ■ 1 of 1 PCs busy┐ ┌ Claude usage per PC (cols 8-12) ──────┐ │
│ │ ■ work-pc   busy   Builder                   │ │ work-pc stream, Dec 2 6:59 PM         │ │  rows 28
│ │ A PC is busy while an agent runs on it. …    │ │ 5-hour 64% allowed resets … ▬▬▬▬▭▭ 4px│ │  meter rows 28
│ └─────────────────────────────────────────────┘ └───────────────────────────────────────┘ │
│ ┌ Pull requests (cols 1-7)  ⓘ ────────────────┐ ┌ Agents (cols 8-12) ────────────────────┐ │
│ │ PRs per day: opened bars, merged 2 px ticks  │ │ Running now: rows 32                  │ │
│ │ ■ Opened 9  ▬ Merged 6  Closed 1  Open 2     │ │ Recent runs: rows 32                  │ │
│ │ Per repo table (rows 28)                     │ └───────────────────────────────────────┘ │
│ └─────────────────────────────────────────────┘                                           │
│ ┌ Token use (cols 1-12, below both stacks)  [1 day][7 days] ─────────────────────────────┐ │
│ │ Cost per day, last 30 runs  ▁▂▅▁▃•  (64 high)                                          │ │
│ │ 200k tokens · $6.50 cost-equivalent …                                                  │ │
│ │ By role, Top jobs, Top repos tables (rows 28)                                          │ │
│ └────────────────────────────────────────────────────────────────────────────────────────┘ │
│ embedded console (children): ConsolePane as is, 12 cols                                     │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```
- **Above the 900 px fold:** the header, KPI strip, needs-you, jobs over time, repos overview, jobs by state, Builder
  slots and the tops of Pull requests and Claude usage per PC. In y: 56 header, 20 padding, 112 strip with caption, 12 gap, about 208 for row B,
  12 gap, then row C at about 420.
- **Two independent column stacks, not paired rows** (critique r1: paired 7/5 rows with `items-start` left 45-130 px
  holes under the shorter plate). From `@4xl`, `Columns` (`src/components/work-mode/columns.tsx`) renders a left
  `@4xl:col-span-7 flex flex-col gap-3` (Needs you, Repos overview, Builder slots, Pull requests) and a right
  `@4xl:col-span-5 flex flex-col gap-3` (Jobs over time, Jobs by state, Claude usage per PC, Agents). Token use is
  `Columns`' `after` slot: a `@4xl:col-span-12` block below both stacks (critique r2: in the left stack it left a
  ~455 px dead right column). The dashboard hands its four plates to the usage panels through the `LeadPlates`
  context (the page passes `<UsagePanels>` as `DashboardPane`'s `usage` prop), so all nine plates share the layout.
  Below `@4xl` the column and `after` wrappers are `display: contents` and `order-1` … `order-9` give the §5c
  one-column order (the same classes order the plates inside each stack). The console follows, full width.
- **Stack bottoms within 160 px** in both lanes at 1440 and wider (fix 2 measured work 93 px, personal 45 px).
  Critique r2 put Builder slots in the right stack; with the personal lane's empty Needs you that left the stacks
  274 px apart, so Builder slots (about 101 px) sits in the left stack, which brings both lanes inside the bound.

### 5c. 390 × 844 (phone; one column)
```
┌ header 48: [work] dashboard ─────┐
│ ┌ Lane statistics ─────────────┐ │  2 cols × 4 rows, cells ≈ 178 × 88
│ │Open jobs      │Needs you     │ │
│ │4  ~~~~~~•     │2 ~~~~~~•     │ │  (figure over line, as desktop)
│ │…              │…             │ │
│ └──────────────────────────────┘ │
│ caption (2 lines)                 │
│ ┌ Needs you ───────────────────┐ │  each row two lines:
│ │◆ Dark mode     [Approve or r.]│ │  line 1 mark + title (truncates) + action (32 high, right)
│ │  acme/web [awaiting approval] │ │  line 2 repo + first reason chip + the rest as text, 18 px in
│ └──────────────────────────────┘ │
│ Jobs over time (chart 96, 100%)   │
│ Jobs by state (bar + legend)      │
│ Repos overview (line 2 = counts,  │  line 1 mark, slug, 64 × 14 sparkline; line 2 the counts
│   then the chip and state counts) │  (untruncated), then the chip and state counts, wrapping
│ Token use (trend, totals, tables) │  tables drop Cache read / Cache write below @lg (px-1.5
│                                   │  cells) so Name … Cost fit 334 px; inner overflow-x-auto (labelled
│ Builder slots                     │  by the caption); the page never scrolls sideways
│ Claude usage per PC               │
│ Pull requests                     │
│ Agents                            │
│ console                           │
└──────────────────────────────────┘
```
`document.documentElement.scrollWidth ≤ innerWidth` must hold at 390 and at 1440 (the step 5 e2e test).

### 5d. Each part: structure and exact data

Every part below lives in its existing component. The section names are test-bound and must not change:
- Lane statistics
- Needs you
- Repos overview
- Token use
- Agents
- Pull requests
- Claude usage per PC
- the fallback "Claude usage and agents"

The new section names are "Jobs over time", "Jobs by state" and "Builder slots". Each is a `<section aria-labelledby>`
whose visible h2 carries the name.

**1. KPI strip (`Stats`, region "Lane statistics", `aria-label` as today).**
- The strip is a `<section>`, with no brackets span (delete `wm-brackets`) and no inner `rounded-tile` frame. It
  contains:
  - a `<dl class="grid gap-px bg-wm-dash-line rounded-wm-dash border border-wm-dash-line overflow-hidden grid-cols-2 @lg:grid-cols-4 @4xl:grid-cols-8">`
  - a caption `<p>` below it (§8), 12/16 subtle, `pt-2`.
- Each cell is `<StatTile variant="wm" chart={<Sparkline …/>}>`. The `dt` stays a direct child of the tile `div`,
  because the tests use `closest("div")`.
- **Error state.** When `dash` is null, the section shows the existing error sentence in `--wm-amber` on
  `bg-wm-dash-raised` ("The hub is unavailable." or the given error). It has no sparklines.

The eight cells, in this order, all with `tone="plain"`:

| Label (exact) | Figure | Line (series field) | Hint |
|---|---|---|---|
| Open jobs | `stats.open` | `open` (approx.) | `{total} in this lane` |
| Needs you | `stats.needsYou` | `needsYou` (approx.) | `{helpmee} HELPMEE, {devops} devops` |
| Running | `stats.running` | `running` (approx.) | `high {max} in 14 days` |
| Review | `stats.review` | `review` (approx.) | `high {max} in 14 days` |
| Done 7d | `stats.last7.done` | `done7` | `{last7.failed} failed` |
| PRs 7d | `stats.last7.prs` | `prs` (PRs opened per day) | `{sum of 14 days} in 14 days` |
| PR pass rate | `pct(passRate.rate)`, "–" when null | `passRate`, null gaps | `{passed} of {total} closed PRs` or `no closed PRs yet` |
| Build time | `formatDuration(buildTimeMs)` | `buildTimeMs`, null gaps | `median, approx.`, with `title="median, build start to PR (approx.)"` |

- **Figures stay in `--wm-dash-text`.** A Needs-you figure above 0 gets an amber diamond mark
  (`StatusDot status="needs_you" decorative`) before its label. That mark is the only state colour in the strip.
- **Missing series.** If `dash.series` is missing or empty (an older cached payload, or the empty-lane test), cells
  render without a chart and the caption is hidden.

**`StatTile` change (`src/components/ops/stat-tiles.tsx`; only the `wm` variant changes).**
- Move `bg-wm-card px-4 py-3` into a new `box` key of `VARIANT`, with `ops.box = "bg-wm-card px-4 py-3"`, so the
  template string renders the ops class attribute byte for byte as today:
  `flex ${v.tile} min-w-0 flex-col justify-between gap-1 ${v.box} ${className}`.
- Add an optional `chart?: React.ReactNode` prop, rendered as `<dd className="leading-none">{chart}</dd>` after the
  value and before the hint, only when given. The ops pages never pass it.
- The new `wm` values:
  - `tile: "min-h-[100px]"`
  - `box: "bg-wm-dash-raised px-3 py-2.5"`
  - `label: "text-[13px] leading-[18px] font-normal text-wm-dash-muted"`
  - `value: "font-wm-mono font-stretch-[87.5%] text-[20px] leading-6 font-medium"`
  - `hint: "text-xs leading-4 text-wm-dash-subtle line-clamp-2 min-h-8"` (critique r1: truncated hints lost their
    words; critique r2: a two-line hint moved its tile's figure and dot off the row, so every hint reserves two lines)
- With `tone="plain"`, `TONE.plain` (`text-wm-text`) still applies. Add a `wm`-only override so the value is
  `text-wm-dash-text`: give `VARIANT.wm` a `plain` class and pick it when `variant === "wm" && tone === "plain"`. The
  ops output does not change.
- Add a test asserting the ops tile's `className` string equals today's literal.

**2. Jobs over time (new `JobsOverTime` in `dashboard-pane.tsx`; region "Jobs over time").**
- Title bar: h2 "Jobs over time", with "14 days" (12 mono subtle) on the right.
- Body (`p-3`): a `TrendChart` (§5e) 96 px tall over `series`, drawing three things:
  - **bars** for `done` per day, filled `--wm-dash-spark`
  - **failed** stacked on top of each bar, filled `--wm-red`
  - **a line** of `open` per day, stroked `--wm-dash-muted` at 1.25, with today's 4 px dot in `--wm-lane`
- One shared y domain, `[0, max(open, done + failed)]`. The only label is `max {n}` at the top left (mono 12 subtle).
  The x labels are the first day ("Nov 16") at the left and "today" at the right, mono 12 subtle.
- Legend row (28): `─ Open {today's open}` (a 12 × 1.25 line mark in muted), `■ Done {14-day sum}` (an 8 × 8 spark
  square) and `■ Failed {14-day sum}` (an 8 × 8 red square). Words are 13 muted and counts are mono 12 text.
- `aria-label`: `"Jobs over time, 14 days, oldest first. Open: …; today {n}. Done per day: …. Failed per day: …."`
- A visually hidden `<table>` with the caption "Jobs per day" and columns Day, Open, Done, Failed.
- With no series: `No data yet.` (12/16 subtle, `p-3`).

**3. Jobs by state (new `JobsByState`; region "Jobs by state").**
- The data is today's entry, `series.at(-1).byState`: every state with a count, in `JOB_STATE_ORDER`. Today needs no
  "approx." label, since every job is in its current state.
- Each part is `{ key: state, label: stateLabel(state), count, tone }`, with the tone from the §3b mapping.
- Body: `StackedBar label="Jobs by state, today"` (§5e), then the legend list. The region contains **one** `img`, so
  legend marks are `aria-hidden`.
- No parts: `Nothing in the {lane} lane today.`; no series: `No data yet.`

**4. Repo activity (`Repos`; region "Repos overview"; the h2 text stays "Repos overview").**
- Each `li` (`px-3`) is a grid. From `@lg`, line 1 (32 px) is:
  - `StatusDot status` (a role img, kept as today)
  - the slug `Link` (mono 12 text, underlined `decoration-wm-dash-line`, `hover:decoration-wm-dash-text`, `truncate`
    with `title={repo}`, at most `40cqw`)
  - the counts span, unchanged in text: `{open} open · {jobs} job(s)[ · {shortDateTime}]`, mono 12 subtle, truncating
  - in the last column, `Sparkline label="{repo} activity"` 64 × 14 over `series.map(d => d.repos[repo] ?? 0)`
- From `@lg`, line 2 (24 px, only if it has any) is indented 18 px: the open-question chip (amber dim, the only chip)
  and the by-state counts as one muted mono 12 line (`ul role="list" aria-label="Jobs of {repo} by state"`, no chip
  box). Each `li` holds exactly a label span and a count span, so "building2" stays its text; a CSS `::after` "·"
  (subtle) follows every item but the last, so a wrapped line never starts with a separator (critique r2: chip
  overload).
- Below `@lg` (critique r2: the date truncated to "D…"): line 1 is the mark, the slug and the sparkline (right);
  line 2 starts with the counts span, untruncated, then the chip and the state counts, wrapping. One counts span
  serves both: the line-2 wrapper is `@lg:contents` and the span is placed in line 1 from `@lg`.
- Empty: `No active repos in the {lane} lane.`

**5. Cost and tokens trend (inside `Tokens`, region "Token use").**
- The source is `data.recent` filtered to the lane and to `!running`, bucketed by `dayKey(started_at)`. It is a
  contiguous day range from the oldest run's day to today; zero days count 0. Each day holds `cost` (the sum of
  non-null `cost_usd`), `tokens` (`totalTokens`) and `runs`.
- This is a pure function `costByDay(recent, lane, now, tz)` in `work-mode-usage-stats.ts`. It is independent of the
  1 day / 7 days toggle.
- Body, top: the caption `Cost per day, last 30 runs` (12 subtle), then `DayBars` (§5e), 64 px tall, one bar per day.
  Slot width is the plot width / max(14, days), empty slots on the left so today is last; each bar is 60% of its slot,
  capped at 16 px. Past days are `--wm-dash-spark` and only today's bar is `--wm-lane`. `max $x` (mono 12 subtle) sits
  top left; the first day (under its own slot) and "today" sit below, as in Jobs over time. (Critique r1: one day of
  runs drew a 360 × 62 px slab.)
- `aria-label`: `"Cost per day, last 30 runs, {first day} to today: Nov 26 $0.50, Nov 27 $0.00, …; today $2.00. Tokens per day: …"`,
  using `formatCost` and `formatTokens`.
- No lane runs: no chart and no `img`. The existing `No data yet.` sentence stands for the summary part.
- Below it is the existing toggle-driven content, unchanged in copy:
  - the totals line "… tokens · $… cost-equivalent, not billed · n runs"
  - the tables By role, Top jobs and Top repos, as `<table>`s with captions. Table rows are 28 (`py-1.5` with 16 line).
    th is Archivo 12 muted; td is Martian 12. Cells are `px-1.5`, `px-2` from `@lg`. Below `@lg` the Cache read and
    Cache write columns are hidden (`hidden @lg:table-cell`), so Name, Runs, Input, Output and Cost fit 334 px at 390
    (critique r2: the Cost column was clipped).
- Toggle: buttons 24 high (`min-h-6`), 12 Archivo 500. Active is `border-wm-lane bg-wm-lane-dim text-wm-dash-text`;
  inactive is `border-wm-dash-line text-wm-dash-muted hover:bg-wm-dash-hover`. Names "1 day" and "7 days" and
  `aria-pressed` are kept.

**6. Builder slots (new `Slots` in `usage-panels.tsx`; region "Builder slots").**
- **PCs known** is the union, by `device_id`, of the lane's `windows` rows and the lane's `running` runs (`running`
  true). **Busy** means the PC has at least one running run in this lane.
- This is a pure function `slotRows(windows, running, lane)`, returning `{ deviceId, device, busy, roles: string[] }[]`
  sorted by name.
- Title bar: h2 "Builder slots"; on the right the slot row, then the text `{busy} of {known} PCs busy`, mono 12 text,
  as one text node.
- Body: the per-PC rows and the caption only (critique r1: the slot row repeated in the body read as a stray square).
  - **The slot row** (in the title bar). One `<svg role="img">` of 10 × 10 squares, 4 px apart, one per PC in row order. Busy squares are
    filled `--wm-lane`; idle squares are a 1 px stroke in `--wm-dash-spark` with no fill. `aria-label`:
    `"Builder slots: {busy} of {known} PCs busy. work-pc busy, work-laptop idle."`
  - **Per-PC rows (28 each).** A 10 px square (same drawing, `aria-hidden`), the name (mono 12 text), the word `busy`
    or `idle` (12, `busy` in text and `idle` in subtle) and the running roles (`ROLE_LABEL`, 12 muted, comma-joined).
  - **Caption:** `A PC is busy while an agent runs on it. The hub reports no slot capacity.` (12 subtle).
- When both `windows` and `running` are null, or no PC is known: `No data yet.`

**7. Needs you (`NeedsYou`; region "Needs you").**
- Every row is two lines at all widths, fixed at 56 px (critique r2: chip overload): the `li` is
  `grid h-14 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[32px_24px] px-3`.
  - Line 1: `StatusDot state` (as today); the title (Archivo 13/18 500 text, `truncate`, `title={title}`); the action
    `Link` on the right, 32 high below `@lg` and 24 from `@lg` (`px-2`, Archivo 12 500). Help is
    `border-wm-red/80 text-wm-red`; the rest is `border-wm-dash-line text-wm-dash-text hover:bg-wm-dash-hover`.
  - Line 2 (24 px, columns 2-3, so indented 18 px, one line, clipped): the repo (mono 12 muted); the first reason as
    the only chip (mono 12; HELPMEE red dim, any other amber dim, matching the Help action); the other reasons as
    mono 12 subtle text, each its own span, joined ", ", truncating.
- Kept exactly:
  - each `li` holds one link
  - `aria-label="{action}: {title}"`
  - the link text is the action
  - `href=jobHref(id)`
  - the order
  - the empty sentence `Nothing needs you in the {lane} lane.`

**8. PR activity (`Prs`; region "Pull requests").**
- Body, top: `TrendChart` 96 px over `prCounts(...).series` (14 days):
  - **opened** per day as bars in `--wm-dash-spark`, with today's bar in `--wm-lane`
  - **merged** per day as a 2 px tick in `--wm-dash-muted`, as wide as the bar and centred in its slot, at the day's
    value; days with 0 merged draw no tick (critique r2: the merged line slashed through the bars)
- `aria-label`: `"PRs per day, 14 days, oldest first. Opened: …; today {n}. Merged: …. Closed: …."`. Exactly one `img`
  in the region has a name matching /PRs/.
- Legend row: `■ Opened {14d}`, `▬ Merged {14d}` (an 8 × 2 tick mark, `LegendTick`), then words only for `Closed {n}` and `Still open {n}`.
- Then the existing totals sentence. Its text is kept, because the tests match
  `"2 opened · 1 merged · 0 closed"`.
- Then the "Per repo" table, unchanged in content.
- The visible "Per day" table becomes visually hidden (`sr-only`). It keeps its caption "Per day" and its rows.
- The ⓘ note (`title` and `aria-label` = PR_NOTE) is kept.

**9. Embedded console.**
- `children` (the console) render in a full-width cell below the two column stacks, with no added border, radius or
  title bar. The usage panels come in through the `usage` prop.
- `ConsolePane` is untouched.
- Each usage plate carries `enterCls` with stagger 3 (there is no usage wrapper any more); the console wrapper keeps
  its `enterCls` and stagger 4.

**Also kept, restyled only:**
- **Claude usage per PC.** Rows are 28:
  - the device (mono 12 text), source and time (mono 12 subtle) and the stale chip
  - per window: the label, %, status and reset in mono 12, over a **4 px** meter. The track is `bg-wm-dash-hover`; the
    fill is `--wm-lane`, amber or red as today, at 2 px radius.
  - The `role="meter"` names and values are unchanged.
- **Agents.** Rows are 32 and h3s are 12 muted. The copy and links are unchanged.
- **The usage-error fallback** section "Claude usage and agents" is unchanged in text.

### 5e. Chart primitives (`src/components/work-mode/charts.tsx`; one file, no dependency)
These signatures are already fixed by `tests/work-mode/charts-ui.test.tsx`.

**`Sparkline({ label, values, width = 96, height = 16, format = String, approx = false, animate = false })`**: §1.

**`StackedBar({ label, parts, animate = false })`**, with
`parts: { key; label; count; tone: "green"|"amber"|"red"|"blue"|"lane"|"plain" }[]`.
- An `<svg role="img" width="100%" height="12" aria-label>` with `preserveAspectRatio="none"`, `viewBox="0 0 {total} 12"`
  and `style="border-radius:2px"`.
- One `<rect>` per part, `x` at the running sum and `width = count`. Each rect has `stroke="var(--wm-dash-raised)"`
  with `stroke-width="1"` and `vector-effect="non-scaling-stroke"`, which makes the 1 px ground gaps.
- Tone fill: green → `--wm-green`, amber → `--wm-amber`, red → `--wm-red`, blue → `--wm-blue`, lane → `--wm-lane`,
  plain → `--wm-dash-subtle`.
- `aria-label`: `"{label}: {part label} {count}, …; total {n}"`.
- Below the bar is a `<ul>` legend, `mt-2`. Each row is 28 px: an `aria-hidden` 8 × 8 svg square in the tone, the word
  (`part.label`, 13 muted, its own element so `getByText("building")` finds it), and the count right-aligned in mono 12
  text.
- When `total` is 0 the component renders nothing; the caller shows the empty sentence.

**`TrendChart({ label, days, bars?, stack?, line?, ticks?, dot = false, height = 96, highlightTodayBar = false, animate = false })`**
- A `role="img"` box (`aria-label`, `height` px, a 1 px `--wm-dash-line` bottom border as the baseline) holding one
  equal HTML slot per day. Bars (and the red `stack` on top of them) are HTML, `w-3/5 max-w-4`: 60% of the slot and at
  most 16 px, as in `DayBars`, in all three charts (critique r2). `ticks` draw a 2 px `--wm-dash-muted` mark of the
  same width at each day's value (0 draws none).
- The line is an `aria-hidden` svg over the slots (`preserveAspectRatio="none"`, `viewBox="0 0 {days × 10} {height − 1}"`,
  points at the slot centres), stroked 1.25 `--wm-dash-muted` over a halo copy stroked 3.25 `--wm-dash-raised`, both
  `vector-effect="non-scaling-stroke"`, so the line never cuts through a bar (critique r2).
- The today dot (`data-today`) is **an HTML `<span>`**, not an SVG circle, because the SVG stretches. It is
  absolutely positioned over the box at `left: calc({x%} - 2px)` and `top: calc({y%} - 2px)`, 4 × 4,
  `rounded-full bg-wm-lane`, `aria-hidden`.
- The axis labels (`max n`, first day, "today") are HTML, outside the box.
- Lines use the same NaN and flat-line rules as `Sparkline`.

**`DayBars({ label, days, values, minSlots = 14, height = 64, format = String, animate = false })`**: §5d.5. HTML,
not SVG, so the 16 px bar cap holds at any width: a `role="img"` flex row of `max(minSlots, days)` equal slots over a
1 px `--wm-dash-line` baseline; bars `w-3/5 max-w-4`, height `v / max × (height − 1)`, `wm-grow` when animated.

**`SlotRow({ label, slots: { name; busy }[] })`**: §5d.6.

**Accessibility.** Every chart has `role="img"` and an `aria-label` that states the numbers. Colour is always paired
with a word in the legend or the row. No chart is focusable or interactive, and no tooltips are used.

## 6. Motion score

All motion is gated by the existing Work Mode switch. `useEnter()` from `motion-toggle.tsx` is true only when the pane
mounts with motion on, and is never true on the hydration render. `[data-wm-motion="off"]` and
`prefers-reduced-motion` already remove animations globally.

**Load sequence** (only when `enter`):

| Order | What | How |
|---|---|---|
| 0 | KPI strip | `wm-enter` (existing: 180 ms, `--wm-ease-enter`, 6 px rise), `stagger(0)` |
| 1 | Needs you, Jobs over time | `wm-enter`, `stagger(1)` |
| 2 | Repos overview, Jobs by state | `wm-enter`, `stagger(2)` |
| 3 | usage block | `wm-enter`, `stagger(3)` (as today) |
| 4 | console | `wm-enter`, `stagger(4)` (as today) |
| with each plate | lines inside it | **draw-in**: `pathLength="1"`, class `wm-draw` (`stroke-dasharray: 1; animation: wm-draw var(--wm-dur-draw) var(--wm-ease-enter) both; animation-delay: calc(var(--wm-i,0) * var(--wm-stagger) + 120ms)`); keyframe `from { stroke-dashoffset: 1 }` |
| with each plate | bars and bar segments (a `TrendChart` day's bar and stack grow as one; ticks do not move) | class `wm-grow` (`transform-box: fill-box; transform-origin: 50% 100%` for bars, `0 50%` for the stacked bar; keyframe `from { transform: scaleY(0) }` or `scaleX(0)`), 400 ms, same delay |
| after the draw | today dots | class `wm-dot-in`: opacity 0 → 1, 160 ms linear, delay `+ var(--wm-dur-draw)` |

- Charts get `animate={enter}`. Poll refreshes (30 s for the dashboard, 60 s for usage) only change `d` and sizes,
  so nothing re-runs.
- Charts never animate between values, and there are no continuous effects.
- These keyframes and classes go into the Work Mode block of `globals.css`, after `.wm-enter`. They animate only
  `transform`, `opacity` and `stroke-dashoffset`.

**Scroll.** Nothing; there is no scroll-linked motion.

**Hover and focus.**
- Links: the underline colour goes from `--wm-dash-line` to `--wm-dash-text` (`wm-hover`, 120 ms).
- Buttons and action links: the background goes to `--wm-dash-hover` in 120 ms.
- Rows and charts have no hover state.
- Focus is the existing instant `outline-2 outline-wm-blue` plus the frame halo.

**Reduced motion and the switch off.** Content renders complete and still: lines are fully drawn, bars are full height
and dots are visible. Without `enter`, no class is applied at all.

## 7. Assets required

| id | file | size | tier | description | used in |
|---|---|---|---|---|---|
| (none) | n/a | n/a | Tier 0, code only | The charts are SVG drawn by hand in `charts.tsx` from live data. There are no image files, no generated art, no new fonts and no manifest entries | dashboard pane |

`docs/work-mode-design/assets/manifest.json` does not change.

### 7a. World bible (direction A, verbatim)
Art direction for "Work Mode dashboard": a flat, pixel-sharp dark software screen, rendered straight-on, no device,
no perspective. Palette: 85% #0B0C0E graphite-black ground, 10% #111215 raised graphite rows and #ECECEA soft-white
type, 5% #4F9BFF lane blue for light sources only (the last point of each line, the active toggle). Light: none
simulated; flat even screen light, no glow, no bloom, no vignette. Camera: orthographic screen capture, 1:1 pixels,
horizon at the top edge of the content. Texture: none; crisp 1px hairlines at about 9% white, no grain. Physical
mood: ledger, quiet, exact.

### 7b. Effects plan
None. There are no live effects and no fx role. The dashboard has no canvas, no shader and no continuous animation.

## 8. Content (all copy; data comes from the lane at runtime)

| Where | Text |
|---|---|
| h1 | `<span class="text-wm-lane">{lane}</span> dashboard` (unchanged) |
| KPI labels | Open jobs · Needs you · Running · Review · Done 7d · PRs 7d · PR pass rate · Build time |
| KPI hints | see §5d.1 |
| Strip caption | `Lines show 14 days, today last. Earlier days of open jobs, needs you, running and review are approx., from each job's current state.` |
| Plate titles | Needs you · Jobs over time · Jobs by state · Repos overview · Token use · Builder slots · Claude usage per PC · Pull requests · Agents |
| Jobs over time | `14 days`, `max {n}`, `{first day, "Nov 16"}`, `today`; legend `Open {n}`, `Done {n}`, `Failed {n}` |
| Jobs by state | legend words = state labels with spaces ("needs answers", "awaiting approval", "building", "review", "done", "failed"…) |
| Token trend | `Cost per day, last 30 runs` |
| Builder slots | `{busy} of {known} PCs busy`; row words `busy` / `idle`; caption `A PC is busy while an agent runs on it. The hub reports no slot capacity.` |
| PR legend | `Opened {n}`, `Merged {n}`, `Closed {n}`, `Still open {n}` |
| Empty and error | `No data yet.` (every part without data) · `The hub is unavailable.` (stats and usage errors, unchanged) · `Nothing needs you in the {lane} lane.` · `No active repos in the {lane} lane.` · `Nothing in the {lane} lane today.` · `No agent is running in the {lane} lane.` |
| Kept as is (test-bound) | `{open} open · {jobs} jobs · {time}`, `{x} opened · {y} merged · {z} closed`, `… cost-equivalent, not billed · n runs`, `{tokens} tokens · {cost}` in Agents, the PR note, every meter name, "1 day"/"7 days", the table captions By role, Top jobs, Top repos, Per repo, Per day |

The middle dot (·) in the table above separates the items of this spec's table only. On the page, new copy joins
items with commas. The only middle-dot strings left on the page are the test-bound ones in the last row.

## 9. Provenance

| Value | Source |
|---|---|
| Ground, raised, hover, line, text, muted and subtle hexes | given (brief A) |
| `--wm-dash-spark` #6A6A67 | decided (brief's #5A5A58 measured 2.71:1, raised to 3.45:1) |
| Contrast ratios §3c | measured (computed with the WCAG formula) |
| 6 px plate radius, 1 px hairlines, rows 28–32 | given (handoff and brief) |
| 2 px chip radius | given (existing `--radius-tile`) |
| Type sizes 12, 13, 14, 20 | given (brief) |
| 16 px h1 | decided |
| Archivo, Martian Mono, their axes and licences | given (existing layout and DESIGN.md §4) |
| 1064 px pane, 1024 content | measured (1440 − 56 − 320 from `shell.tsx` and `--wm-sidebar-w`) |
| Container breakpoints 512 and 896 | decided |
| Sparkline 96 × 16 / 64 × 14, 1.25 stroke, 4 px dot | given (brief and handoff) |
| Draw 400 ms, `--wm-ease-enter` | given (brief) |
| Dot fade 160 ms and +120 ms delay | decided |
| KPI set and labels | given (red tests `dashboard-ui.test.tsx`, step 3) |
| "PRs 7d" as the eighth cell | decided |
| Cost trend span "last 30 runs" | given (`listRuns limit 30`, handoff) |
| Slot definition | given (handoff) |
| By-state "approx." wording | given (series semantics) |

## 10. Drift guards
1. **Rainbow charts.** Colour spreads into lines, figures and bars "for life". *Rule:* sparkline bodies and bars are
   `--wm-dash-spark` or `--wm-dash-muted`. `--wm-lane` appears only on today's dot or today's bar, the busy slot squares
   and the active toggle. State tones appear only in marks, chips, the failed bar segment and the by-state bar. The
   critic checks one 1440 shot: count the lane-coloured marks in the KPI strip, and there must be exactly 8.
2. **Cards creeping back.** Charts get framed inside plates, or the console gets a wrapper. *Rule:* one plate level.
   Inside a plate there are only rows, hairlines, charts and legends: no element with a border and a background inside
   a plate except chips and buttons. No brackets anywhere; the test asserts there is none.
3. **Invented numbers.** A 14-day cost line, a slot capacity, a "vs last week %" or zero-padded figures. *Rule:* every
   chart reads only from `series`, `prCounts().series`, `costByDay()` or `slotRows()`, and its aria-label states those
   same numbers. A part without data shows `No data yet.` and draws nothing.

## 11. Definition of done
- `npm run lint && npm run typecheck && npm test && npm run e2e` pass. This includes the red tests of steps 2–5
  (`charts-ui`, `dashboard-ui`, `usage-panels-ui`, `work-mode.spec.ts` "ledger dashboard") and every existing test.
  Assertions about the old layout may change only where the handoff allows, as the brackets assertion already did.
- `git diff --stat main` shows none of these files: `shell.tsx`, `console-pane.tsx`, `transcript.tsx`, `bits.tsx`
  (the last one may change only if a constant is exported, never restyled).
- The ops `StatTile` class attribute is byte-identical (new assertion), and `/ops/jobs` shots match before and after.
- Contrast pairs from §3c are added to `contrast.test.ts` and pass. No text in the pane is under 12 px.
- After shots of the dashboard, work and personal lanes, at 1440 × 900 and 390 × 844, are in
  `docs/screenshots/dashboard-redesign/after-*.png` next to the before shots. `scrollWidth ≤ innerWidth` holds at both
  widths.
- The critic checks on the shots:
  - All nine parts are visible for the current lane only.
  - Each KPI has its line, and the one lit dot per line is in the lane colour (blue on work, green on personal).
  - There are no brackets, no glow and no card-in-card.
  - Rows measure 28–32 px.
  - There is one focal row (the strip) at the top of the 1440 shot.
- Motion switch off, or reduced motion: the first frame equals the settled frame. Switch on: lines draw once on mount
  and never redraw on poll.
