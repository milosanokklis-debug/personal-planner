# Direction A: Ledger (densest; one row per fact, a sparkline in every row)

**Owner note (<=100 chars):** Densest: every number carries its own 14-day line; reads like a quiet ledger.

## World bible (verbatim at the top of every frame prompt)
Art direction for "Work Mode dashboard": a flat, pixel-sharp dark software screen, rendered straight-on, no device,
no perspective. Palette: 85% #0B0C0E graphite-black ground, 10% #111215 raised graphite rows and #ECECEA soft-white
type, 5% #4F9BFF lane blue for light sources only (the last point of each line, the active toggle). Light: none
simulated; flat even screen light, no glow, no bloom, no vignette. Camera: orthographic screen capture, 1:1 pixels,
horizon at the top edge of the content. Texture: none; crisp 1px hairlines at about 9% white, no grain. Physical
mood: ledger, quiet, exact.

## Palette (dashboard-scoped; new literals in the first `:root`, rail and sidebar untouched)
| Token | Hex | Job | Contrast of text on it |
|---|---|---|---|
| `--wm-dash-ground` | #0B0C0E | main pane ground (replaces the blue-tinted #080A0E and the 24px grid on the dashboard only) | text 16.5, muted 8.0, subtle 6.0 |
| `--wm-dash-raised` | #111215 | section plates, KPI strip | text 15.8, muted 7.7, subtle 5.7 |
| `--wm-dash-hover` | #17181B | row hover, chart track, toggle well | subtle 5.4 |
| `--wm-dash-line` | #1F2023 | 1px hairlines between rows and plates | (non-text) |
| `--wm-dash-text` | #ECECEA | figures, titles, row names | |
| `--wm-dash-muted` | #A6A6A3 | labels, axis ticks, secondary values | |
| `--wm-dash-subtle` | #8E8E8B | captions, "approx." notes, empty states | 5.4 minimum |
| `--wm-dash-spark` | #5A5A58 | sparkline body (non-text, 3.0:1 vs ground as a graphic) | |
| accent | `--wm-lane` (#4F9BFF work / #34D08A personal) | last point of each sparkline, active 1d/7d toggle, focus | 6.3+ |
| states | existing `--wm-amber`, `--wm-red`, `--wm-green`, `--wm-blue` | needs-you, failed, running, review: only in state marks and the by-state bar | 6.3+ |
No corner brackets, no lane grid, no glow on the dashboard.

## Type (repo's own fonts, no new files)
- Archivo (wdth 100) for every label, title and sentence: titles 14/20 weight 600, labels 13/18 weight 400,
  captions 12/16. No size above 14 except KPI figures. Sentence case, untracked.
- Martian Mono (wdth 87) for every figure and machine value: KPI figures 20/24 weight 500, table numbers 12/16,
  `tabular-nums`, lowercase as data gives it.
- Hierarchy by weight and colour (text vs muted), not by scale: the whole page uses four sizes (12, 13, 14, 20).

## Layout of the key screen
Main pane 1160px at 1440 (sidebar 280 unchanged); padding 20px; 12 columns, 12px gutters; vertical rhythm 12px
between plates, 0 inside (rows separated by hairlines). Plates: radius 6px, 1px `--wm-dash-line`, no shadow.

**1440 (900 tall, above the fold: header, KPI strip, needs-you, jobs over time, by state):**
```
| work dashboard                                    updated 6:59 pm      | 40px header, 14/600 + 12 muted
|-------------------------------------------------------------------------|
| Open 5 ~~ | Needs you 3 ~~ | Running 1 ~~ | Review 1 ~~ | Done 7d 1 ~~ | Failed 0 ~~ | PRs 2 ~~ | Cost $6.50 ~~ |  64px, 8 cells, hairline-divided
|-------------------------------------------------------------------------|
| Needs you (3)                cols 1-7  | Jobs over time   14d   cols 8-12|
|  row 36px: mark  title  repo  reason  [Answer] | 2 lines: opened / closed, 120px |
|                                         | Jobs by state: one 12px stacked bar + legend rows |
|-------------------------------------------------------------------------|
| Repo activity  cols 1-7: table rows 32px: repo | open | by-state chips | 14d sparkline | last |
| Builder slots  cols 8-12: one row per PC: name | 4 slot squares (filled = in use) | 2/4 |
|-------------------------------------------------------------------------|
| Cost per day (7d bars) cols 1-4 | Tokens by role table cols 5-9 | PR activity 14d cols 10-12 |
| Usage windows per PC: thin 4px meters, one row each, full width                      |
| Recent runs (table, 28px rows) cols 1-12                                              |
| Embedded console slot: full width, 1px hairline frame, 6px radius, 40px title bar with "Open console" link |
```
**390:** one column, 16px padding. KPI strip becomes a 2 x 4 grid of 56px cells, each keeping its sparkline
(48 x 12). Needs-you rows wrap to two lines, action button right-aligned on line 1. Charts become 100% wide, 96px
tall; repo activity drops the chips into a second line; tables turn into stacked key/value rows; console slot last.

## Chart style
Sparklines and line charts only, plus one stacked bar for by-state. 1.25px strokes in `--wm-dash-spark`, no fill,
no gridlines except one baseline hairline; the final point is a 4px dot in `--wm-lane` with the value beside it in
mono 12. By-state bar: 12px tall, segments in state colours with 1px ground gaps and a legend of mark + word +
count (never colour alone). Each chart: `role="img"`, `aria-label` with the numbers, a visually hidden table.
Charts draw in once on enter (stroke-dashoffset 400ms, `--wm-ease-enter`); off under the motion toggle.

## Signature move
Every figure on the page sits on its own 14-day line, greyscale, with only today's point lit in the lane colour,
so the whole dashboard is one column of "now" dots you scan top to bottom.

## Why it fits
The owner works the dashboard as a status read; a ledger of figure + trend answers "is this normal?" without opening
a chart, and lighting only today keeps the page quiet.
