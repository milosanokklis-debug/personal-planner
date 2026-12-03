# Direction B: Two rooms (calmest; charts left, a needs-you inbox right)

**Owner note (<=100 chars):** Calmest: charts on the left, needs-you as a pinned inbox on the right; one warm accent.

## World bible (verbatim at the top of every frame prompt)
Art direction for "Work Mode dashboard": a flat, pixel-sharp dark software screen, rendered straight-on, no device,
no perspective. Palette: 85% #0E0E0D warm charcoal ground, 10% #151514 raised charcoal panels and #EEEDE9 paper-white
type, 5% #D99E78 baked-clay accent for light sources only (needs-you marks and its count). Light: none simulated;
flat even screen light, no glow, no vignette. Camera: orthographic screen capture, 1:1 pixels, horizon at the top
edge of the content. Texture: none; soft 1px edges at about 8% white, generous 12px corners. Physical mood:
unhurried, warm, conversational.

## Palette (dashboard-scoped; new literals in the first `:root`, rail and sidebar untouched)
| Token | Hex | Job | Contrast of text on it |
|---|---|---|---|
| `--wm-dash-ground` | #0E0E0D | main pane ground, warm neutral (no grid, no brackets) | text 16.5, muted 8.0, subtle 6.0 |
| `--wm-dash-raised` | #151514 | chart panels, the inbox column | text 15.6, muted 7.6, subtle 5.7 |
| `--wm-dash-hover` | #1C1C1A | inbox row hover, selected toggle | subtle 5.3 |
| `--wm-dash-line` | #262624 | 1px panel edges (about 8% white) | (non-text) |
| `--wm-dash-text` | #EEEDE9 | figures, titles | |
| `--wm-dash-muted` | #A9A7A1 | labels, axis ticks | |
| `--wm-dash-subtle` | #918F89 | captions, empty states | 5.3 minimum |
| `--wm-dash-area` | #2A2A27 | area fill under lines (graphic) | |
| `--wm-dash-clay` | #D99E78 | the one accent: needs-you marks, its count, the inbox's top rule | 7.4+ |
| lane | `--wm-lane` | chart lines only (one series per chart in the lane tone) | 6.1+ |
| states | existing `--wm-red`, `--wm-green`, `--wm-blue`; `--wm-amber` is replaced on this page by clay | by-state bar and marks | 6.1+ |

## Type (repo's own fonts, no new files)
- Archivo (wdth 100) for everything a person reads, including figures: KPI figures 28/32 weight 500 `tabular-nums`,
  panel titles 15/20 weight 600, body and inbox titles 15/22 weight 400, labels 13/18, captions 12/16.
- Martian Mono only for ids, slugs, times and token counts inside rows (12/16), never for headings or KPI figures.
- Five sizes: 12, 13, 15, 28 and the 15/600 title.

## Layout of the key screen
Main pane 1160px at 1440; padding 32px; 12 columns, 24px gutters; 24px between panels. Panels: radius 12px, 1px
`--wm-dash-line`, `--wm-dash-raised`, padding 20px, no shadow. Two rooms: content cols 1-8, inbox cols 9-12, the
inbox `position: sticky; top: 24px` so it stays as the left room scrolls.

**1440:**
```
| work dashboard                                                           | 48px, 18/600
| 5 open    3 need you    1 running    $6.50 today    2 PRs this week      | 72px KPI line, no boxes: figure 28 over label 13, 40px apart
|---------------------------------------------|---------------------------|
| Jobs over time (14d) area + line  cols 1-8  | Needs you (3)    clay rule |
|   200px tall, opened line in lane, closed   |  card-less rows, 64px:    |
|   as area                                   |  clay mark  title 15      |
|---------------------------------------------|  repo  reason 13 muted    |
| Jobs by state (cols 1-4) | Repo activity    |  [Answer] text button      |
|  horizontal bars, 6 rows | (cols 5-8) mini  |---------------------------|
|                          | bars per repo    | Builder slots             |
|---------------------------------------------|  per PC: "work-pc 2 of 4" |
| Cost and tokens (7d) cols 1-8: bars + line  |  with a 6px meter         |
|---------------------------------------------|---------------------------|
| PR activity cols 1-4 | Usage windows cols 5-8 | (inbox ends)            |
| Embedded console slot: cols 1-12, 12px radius, 360px min height          |
```
**390:** one column, 16px padding. KPI line wraps to a 2 x 3 grid of figures, no boxes. The inbox moves to the
top, directly under the KPI line (it is the reason to open the page), not sticky. Charts follow at 100% width,
160px tall; by-state and repo activity stack; builder slots after PR activity; console slot last.

## Chart style
Soft area charts: one line in the lane tone at 1.5px over a `--wm-dash-area` fill, rounded joins; horizontal bars
with 4px end radius; three horizontal gridlines at 6% white, labels on the left in muted 12. Never more than two
series per chart; a second series is drawn as the neutral area, never a second hue. Accessible name, text table,
legend words. Charts fade and rise 8px on enter (180ms), off under the motion toggle.

## Signature move
Needs-you leaves the grid and becomes a pinned inbox column, the only thing on the screen in the warm clay accent,
so the eye lands on "what wants me" first and the charts recede beside it.

## Why it fits
The dashboard's one real job is "answer what's waiting"; giving that list its own room and the page's only warm
colour makes the action obvious while the rest stays as calm as a chat screen.
