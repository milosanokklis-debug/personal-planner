# Direction C: Timecode

**Note for the owner:** strict monochrome with set-in-mono headings, where the colour is only your jobs: the dashboard opens on a single strip showing every job in this lane on its way from draft to done.

## Idea (from the subject)
Every job walks the same path: draft, ready, qualifying (with its questions), approved and building, review, then
closed. Today that path is scattered over state words. Here it is the main object on the screen, a lifecycle strip
read like a timecode rail, with tick marks and real stage labels. The chrome has no hue at all: ivory on graphite, a
mono-led type voice, and a single 1 px ivory line for every selection. The only colours on the screen are the status
colours of real jobs.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a monochrome editing console with a timecode rail. Palette: 85% #060606 graphite black, 10%
#0E0E0F deep grey panel, 5% #ECECE7 ivory for light sources only. Light: flat and even, no glows, the only colour in
small status marks along one horizontal rail. Camera: orthographic, straight-on, no perspective, horizon not
visible. Texture: fine tick marks along panel edges, no grain. Physical mood: exact, still, legible.

## Palette (`--wm-*`, every pair checked)
| Token | Hex | Role |
|---|---|---|
| `--wm-backdrop` | #020202 | composer and input wells |
| `--wm-frame` | #060606 | sidebar, top bars |
| `--wm-panel` | #09090A | main pane ground |
| `--wm-card` | #0E0E0F | panels, the lifecycle strip |
| `--wm-card-2` | #141416 | hover, selected row |
| `--wm-border` | #1E1E20 | panel edges, rules |
| `--wm-border-strong` | #2A2A2D | strip column dividers |
| `--wm-field-border` | #6A6A70 | inputs, mic button |
| `--wm-text` | #ECECE7 | ivory: text, primary fill, selection line, focus ring |
| `--wm-muted` | #A9A9A3 | secondary text |
| `--wm-subtle` | #90908B | hints, placeholders, tick labels |
| `--wm-blue` | #5EA4FF | Work lane, review state, links |
| `--wm-green` | #46D483 | Personal lane, running state |
| `--wm-amber` | #F2B83B | needs you, questions |
| `--wm-red` | #FF6E60 | failed, HELPMEE, cancel |
| `--wm-*-dim` | the tone at `/ 0.13` | status tints |
| new `--wm-tick` | `rgb(236 236 231 / 0.08)` | tick rails and registration marks |

Every surface is darker than today's token of the same name (relative luminance 0.39x to 0.60x of today's value), as the handoff asks.
Contrast (repo test formula, 89 pairs, all pass): text 16.3:1 on card; subtle 5.7:1 on card-2 (lowest text pair);
every tone on its dim tint over card, card-2, panel and frame at 4.5:1 or more; frame text on ivory 17.1:1 and on
blue 7.9:1; field border 3.6:1 or more; tinted borders and Northlane pairs pass. Text stays 4.5:1 over a tick pixel.
Tokens are plain hex or `rgb(/ a)` in the first `:root` block, the only form `contrast.test.ts` parses. Focus: a 2 px
ivory outline at a 2 px offset (13:1 or more on every surface). It replaces the blue ring, so the test's focus case
is extended to ivory, not removed.

## Type
- **Lead voice: IBM Plex Mono** (`IBM_Plex_Mono`, static weights 400, 500 and 600). Page title 22 px at 500, panel
  titles 14 px at 600, stat figures 28 px at 500, plus every machine value, the strip's stage labels and the times.
  Sentence or lower case, untracked, tabular by nature.
- **Text: Public Sans** (variable 100-900, `Public_Sans`): sentences, job titles, questions and chat at 14.5 px / 1.55,
  weight 400; buttons 500.
- Provenance: this is the taste engine's dealt face (kit-design has no pairing tool) for the app sheet (`draw.mjs --app --kind devtools --tone technical`,
  style `data-terminal`, seed 798077632). The sheet's text face is Public Sans, and the sheet's first "face" option
  is figures in IBM Plex Mono, here pushed one step further to carry the headings too. That is the decision that
  gives the screen its voice. Both OFL (google/fonts `ofl/publicsans`, `ofl/ibmplexmono`) and present in next 16.4.6
  `font-data.json`. Scoped to the Work Mode layout.

## Layout
**Sidebar, desktop (280 px, `--wm-frame`).**
- Brand row (48 px): back arrow, then `golem / work-mode` in Plex Mono. Under it, a 20 px readout line in subtle mono:
  three spans with a 12 px gap and no separators (`work`, `6 open`, `2 running`), counted from the board the shell
  already polls (`LaneBoard.repos[].jobs[].state`).
- Nav: Dashboard, Console and New job on 32 px rows. The active row is ivory text with a 1 px ivory line under the
  label, exactly as wide as the label; there is no fill.
- Sidebar view: Repos / Jobs as text tabs with the same 1 px line on the active one.
- Repo rows: chevron, glyph, slug and question count as today. On the far right, a 6-cell micro strip (4 x 8 px
  cells, the stage of each of its jobs in its status tone), `aria-hidden`, because the count and glyph already say it.
- Foot: the lane switch, then the motion row with the label "Motion" and the state word `on` or `off` in mono.

**Phone drawer.** The same column at `min(20rem, 85vw)`. The readout line wraps under the brand. The micro strips stay.
The motion row sits above the lane switch.

**Dashboard, desktop.**
1. Header (56 px): the h1 "work dashboard" in Plex Mono 22 px, the lane word in its tone. Tick rail along the
   header's bottom edge.
2. **The lifecycle strip** (full width, about 168 px, `--wm-card`). There are 6 stage columns divided by 1 px
   `--wm-border-strong` lines: draft · ready (ready, claimed) · qualifying (qualifying, questions, needs answers,
   awaiting approval) · building (approved, building, running) · review · closed in the last 7 days (done, failed,
   dead, cancelled).
   - Data: drawn only from counts the dashboard payload already carries. The open stages sum
     `LaneDashboard.repos[].byState` per state; the closed column is `stats.last7.done` plus `stats.last7.failed`.
     No data or API change.
   - Each column has its stage label in mono 12 px and its count in Plex Mono 28 px.
   - One 10 x 18 px mark per job counted, in the state's status tone (anonymous marks, no ids); done marks are
     ivory at 30%, failed marks red.
   - A tick rail runs along the top edge, with a long tick at each column boundary.
   - It is a `figure` with an sr-only sentence ("2 in draft, 1 qualifying, 3 building, 1 in review, 9 closed this
     week"). The marks are not focusable, and no behaviour is added.
3. Lane statistics as one dense line of 7 mono cells under the strip, figures at 20 px (the strip's counts at 28 px
   stay the largest figures on the screen).
4. Needs you (8 columns) beside Repos overview (4 columns), then the usage panels in a 2-column grid.

**Dashboard, phone.** The strip turns into 6 rows (stage label, count, marks wrapping). Then the stats as a 2-column
list, Needs you, Repos overview and the usage panels.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| Tick rails: 1 px ticks every 8 px, a long tick every 48 px, at 8% ivory | header bottom edge, the strip's top edge | measures the strip; reads as an instrument |
| Registration marks: 6 px crosshair corners, 1 px, 8% ivory | the four corners of the main pane | frames the work area; no text nearby |
| Readout line | sidebar brand row | real live values (lane, open count, last sync) |
| 1 px ivory selection line | nav, tabs, view switch | selection without fill or hue |
| Mono as the lead voice | headings, figures, machine values | the material; untracked, never in capitals |

## Motion set (all under the toggle; `[data-wm-motion="off"]` removes every one)
- Strip sweep: a 1 px ivory playhead at 25% crosses the lifecycle strip left to right, 2.8 s, `cubic-bezier(.6,0,.4,1)`,
  once every 12 s.
- Running marks: opacity 1 to 0.6 and back, 1.6 s, ease-in-out.
- Panel entry: opacity only, 140 ms, no travel, no stagger. This is the quietest of the three.
- Digit roll when a count changes on the 30 s poll (strip counts and stats): `translateY(40%)` to 0 with opacity,
  160 ms. Nothing animates on first paint.
- Hover: the selection line grows from its centre (`scaleX` 0 to 1, 140 ms). Focus appears instantly.
- The toggle defaults off under reduced motion and persists in localStorage. When off, the strip is fully static.

## Signature move
The lane's whole pipeline in one strip: every job as a coloured mark standing in its lifecycle stage on a ticked
rail, on an otherwise colourless console, so a glance answers "where is everything and what is stuck".

## Waivers and profile
- The handoff asks for mono labels and fine structure, so the mono and hairline bans are waived on the record. Mono
  is the material here (ids, slugs, steps, times and the stage path). The ticks and marks each have one job, listed
  above. There is no glow in this direction: focus is an ivory outline.
- `dark-cyber` applies in its app form, with no hero plate: L1 the graphite base, L2 the tick rails and registration
  marks, L5 the strip and stats (real values only), L7 the sweep and hover. There is no L3 light by choice; the
  strip is the focal point.
- This direction adds one new visual (the strip and the micro strips), drawn from data the board and stats already
  carry. It is the most build work of the three.

## Style frames wanted
The dashboard at 1440 x 900 in the Work lane with jobs spread across the strip (one amber mark in qualifying, two
green in building, one blue in review, nine in closed), and the phone drawer open at 390 x 844 showing the micro strips.
