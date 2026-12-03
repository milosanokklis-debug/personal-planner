# Direction C: Shared clock (small multiples on one 14-day axis)

**Owner note (<=100 chars):** Small multiples on one shared 14-day axis; hover a day and every chart answers.

## World bible (verbatim at the top of every frame prompt)
Art direction for "Work Mode dashboard": a flat, pixel-sharp dark software screen, rendered straight-on, no device,
no perspective. Palette: 85% #09090A near-black ground, 10% #121214 tiles a single tone step up and #F2F2F3 white
type, 5% #4F9BFF lane blue for light sources only (one highlighted day column across all charts). Light: none
simulated; flat even screen light, no glow, no vignette. Camera: orthographic screen capture, 1:1 pixels, horizon at
the top edge of the content. Texture: none; no outlines, surfaces separated by tone alone, 8px corners. Physical
mood: aligned, rhythmic, instrumental.

## Palette (dashboard-scoped; new literals in the first `:root`, rail and sidebar untouched)
| Token | Hex | Job | Contrast of text on it |
|---|---|---|---|
| `--wm-dash-ground` | #09090A | main pane ground (no grid, no brackets) | text 17.8, muted 8.9, subtle 6.6 |
| `--wm-dash-raised` | #121214 | every tile; no border, the tone step is the edge | text 16.7, muted 8.4, subtle 6.2 |
| `--wm-dash-hover` | #1A1A1D | hovered day column band, toggle well | subtle 5.8 |
| `--wm-dash-text` | #F2F2F3 | figures, tile titles | |
| `--wm-dash-muted` | #ADADB2 | axis labels, legend words | |
| `--wm-dash-subtle` | #94949A | captions, "approx." | 5.8 minimum |
| `--wm-dash-bar` | #3A3A3F | default bar fill (graphic, 3.1:1 on tile) | |
| `--wm-dash-bar-2` | #6B6B72 | second series bar fill | |
| accent | `--wm-lane` | the highlighted day's bars across every tile, today's label | 6.2+ |
| states | existing `--wm-amber`, `--wm-red`, `--wm-green`, `--wm-blue` | by-state segments and needs-you marks only | 6.2+ |
No lines at all inside the dashboard except the console slot's frame (it hosts a real terminal).

## Type (repo's own fonts, no new files)
- Archivo for titles and labels: tile titles 13/18 weight 600, labels 12/16, page title 16/600.
- Archivo condensed (the `wdth` axis at 75) for every figure: tile headline figure 24/28 weight 600 `tabular-nums`,
  the figure for the highlighted day; this keeps 14 days of numbers narrow.
- Martian Mono only for slugs and ids in the needs-you and repo rows (12/16).
- Four sizes: 12, 13, 16, 24.

## Layout of the key screen
Main pane 1160px at 1440; padding 24px; 4-column tile grid, 12px gaps; every chart tile 268 x 176px with the same
x-axis (14 days, 14 bars, 12px bar, 4px gap) so the day columns line up vertically across rows. Tiles: radius 8px,
`--wm-dash-raised`, padding 16px, no border, no shadow.

**1440:**
```
| work dashboard                     14 days ending Wed 2 Dec    [1d][7d]  | 40px
| tile: Open jobs 5      | tile: Jobs opened/closed | tile: Done/failed  | tile: Cost per day $6.50 |  row 1: 176px
|   bars of open count   |   paired bars           |   paired bars       |   bars                   |
| tile: PRs opened/merged| tile: Tokens per day    | tile: Builder slots | tile: Jobs by state      |  row 2: 176px
|   paired bars          |   bars                  |   per PC 4 squares  |   one stacked column     |
|-------------------------------------------------|-----------------------------------------|
| Needs you (3) cols 1-2: rows 40px, mark title repo reason [Answer] | Repo activity cols 3-4: per repo a 14-bar strip on the same axis |
| Usage windows per PC: full width, 6px meters on the tile tone                              |
| Embedded console slot: full width, 8px radius, 1px #26262A frame (the only line), 400px   |
```
Needs-you starts at y = 24 + 40 + 2 x 188 = 440px, so at 1440 x 900 it and eight charts are above the fold. The
Open jobs tile's caption reads "3 need you" in amber, so the count is also read in row 1.

**390:** one column, 16px padding. Tiles go full width (358px), 132px tall, 14 bars kept (bar 18px). The tile order
becomes: needs-you list first, then open jobs, opened/closed, done/failed, cost, PRs, tokens, slots, by state, repo
activity (repos as a list with a 7-day strip), usage meters, console. Tapping a bar pins that day across tiles.

## Chart style
Bars only, never lines: 14 vertical bars per tile in `--wm-dash-bar`, paired series as two half-width bars
(`--wm-dash-bar` and `--wm-dash-bar-2`) with a word legend; no gridlines, no axis lines; day labels only under the
first and last bar (12px muted). By-state as one stacked column with mark + word + count beside it. Accessible
name, text table per tile. Bars grow from the baseline once on enter (scaleY, 240ms, 20ms stagger per bar); off
under the motion toggle.

## Signature move
All charts share one 14-day clock: hover, focus or tap a day in any tile and that day's bar lights in the lane
colour in every tile at once, each tile's headline figure switching to that day's value.

## Why it fits
The owner's questions are about "when": when did jobs pile up, which day cost the most, did PRs follow; one shared
axis answers them across every series in a single gesture, and keeps a dense page aligned and calm.
