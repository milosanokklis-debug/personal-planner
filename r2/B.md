# Direction B (round 2): Lane signal, full dark

**Note for the owner:** Lane signal taken as far as it goes: a black ground, the brightest text and rules, and the densest sidebar. It has 24 px rows and 11 px icons, and about 29 repos are in view.

## What changed from round 1, in answer to the feedback
This brief pushes all three parts of the feedback further than A does, so you can see the far end of the range.

**Darker.** The backdrop is pure black (#000000).
- The sidebar frame is at 0.33x round 1's luminance, and the panel at 0.38x. Both are close to black.
- The cards stay a visible step above the ground (card to panel 1.042). Every surface is also outlined by a brighter rule.

**More contrast.**
- Text is nearly white. Secondary text and hints are brighter than in A (subtle on card-2 is 8.4:1; round 1 had 5.9:1).
- Rules are clearly visible lines (border on card is 1.53, round 1 1.16; the strong border is 2.06, round 1 1.39).
- The rail is at 85%, and the active tick is solid with no glow, so the edges read crisp rather than soft.
- The four status tones keep round 1's hexes. On black they gain contrast without turning pastel.

**Smaller sidebar.**
- The sidebar is 240 px wide.
- Every row is at the 24 px minimum target, and the icons are 11 px.
- Status marks are 7 px.
- The foot is a single 28 px row.

**Unchanged:** the idea, the type pairing, the signature, the dashboard layout and the motion set.

## Idea (from the subject)
Work Mode has two lanes, Personal and Work. The lane becomes the circuit the screen runs on: the only accent is the colour of the lane you are in, and the sidebar's repos and live jobs hang off one vertical signal line, like taps on a bus. Here the circuit sits on true black, the way a terminal does at night.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a precision instrument panel on a true-black display, set very dense and small: hairline-thin single-line
rows, tiny icons, almost no spacing. Palette: 85% #020304 true near-black, 10% #0A0C10 black slate panel, 5% #4F9BFF signal blue (#34D08A signal
green in the Personal lane) for light sources only. Light: a single sharp unglowing line of light running vertically
along the sidebar's inner edge, crisp bright hairline panel edges, no bloom. Camera: orthographic, straight-on, no
perspective, horizon not visible. Texture: a barely visible 24 px square grid on the backdrop, no grain on panels.
Physical mood: stark, exact, live.

## Palette (`--wm-*`, every pair checked)
| Token | Hex | Today | Round 1 | Role |
|---|---|---|---|---|
| `--wm-backdrop` | #000000 | #050506 | #030405 | composer and input wells, page edge |
| `--wm-frame` | #020304 | #0b0b0d | #07090C | sidebar, top bars |
| `--wm-panel` | #040507 | #111113 | #0A0D11 | main pane ground |
| `--wm-card` | #0A0C10 | #151518 | #0F1318 | panels, stat cells |
| `--wm-card-2` | #101419 | #1c1c20 | #151B22 | hover, selected row, nested cell |
| `--wm-border` | #29333F | #242428 | #1A222B | panel edges, row rules |
| `--wm-border-strong` | #3A4756 | #303036 | #253039 | stat-strip dividers, scrollbar |
| `--wm-field-border` | #7A8696 | #62626c | #64707F | inputs, mic button |
| `--wm-text` | #F7F9FB | #f2f2f3 | #E8EDF3 | body and headings |
| `--wm-muted` | #C4CCD6 | #a3a3ab | #A6B0BD | secondary text, idle nav labels |
| `--wm-subtle` | #A6B0BD | #8e8e98 | #8D98A6 | hints, placeholders, timestamps |
| `--wm-blue` | #4F9BFF | #3d95ff | #4F9BFF | Work lane, review, links, focus ring |
| `--wm-green` | #34D08A | #22c55e | #34D08A | Personal lane, running |
| `--wm-amber` | #F3B53F | #f5b301 | #F3B53F | needs you, questions |
| `--wm-red` | #FF7366 | #f4685a | #FF7366 | failed, HELPMEE, cancel |
| `--wm-*-dim` | the tone at `/ 0.13` | `/ 0.12`-`0.14` | `/ 0.13` | status tints, active nav fill |
| `--wm-dot-off` | #1E252F | #1e1e22 | (not set) | empty meter cell (no component uses it today) |
| new `--wm-lane`, `--wm-lane-dim` | the lane's tone and its dim tint | | | set on the frame per lane |
| new `--wm-rail` | the lane tone at `/ 0.85` | | `/ 0.35` | the signal rail |
| new `--wm-grid` | `rgb(79 155 255 / 0.06)` or `rgb(52 208 138 / 0.06)` | | | backdrop grid |

**Contrast.** I computed 72 pairs with `contrast.test.ts`'s own formula, using `<work>/scratch/contrast-r2.mjs`; the results are in `pairs-B.txt`. They include every pair the test checks, plus the rail, the grid, the active-nav fill and frame text on green. All of them pass.
- **Text on surfaces:**
  - Text on card is 18.5:1 (round 1 15.8).
  - Muted on card-2 is 11.4:1.
  - Subtle on card-2 is 8.4:1 (round 1 5.9).
- **Status tones:**
  - The lowest text pair is blue on its dim tint over card-2, at 5.47:1 (today 4.66, round 1 5.05).
  - Text on the lane-dim fill over the frame is 17.1:1 (blue) and 16.5:1 (green).
  - Frame text on solid blue is 7.3:1, and on solid green 10.4:1.
- **Edges and decoration:**
  - The field border is 5.3:1 to 5.7:1.
  - `border-wm-amber/60` and `border-wm-red/80` are 4.4:1 or more on panel, frame and card.
  - The rail on the frame is 5.5:1 (blue) and 7.6:1 (green).
  - Subtle text over the brightest grid pixel is 8.8:1.
- **Northlane:** the Northlane pairs over `wm-card` still pass.

## Type
Archivo (headings at `font-stretch: 75%`, weight 650; body at 100%, weight 400) with Martian Mono for machine values, the same as round 1. The only change is that the sidebar's mono slugs use Martian Mono at its narrowest width, **wdth 75**, so the full `owner/repo` fits a narrower column.

Scale (px): 12 label, 12 sidebar mono, 12.5 sidebar label, 14.5 body, 16 panel title, 22 page title, 34 stat figure. Nothing goes below 12, to stay within `readability.test.ts`.

## Layout

### Sidebar sizes: today against this direction (desktop)
Today's rendered heights are computed from the classes, not measured. The shell sets `text-sm leading-relaxed` (14 px at 1.625).

| Element | Today (classes → rendered) | Direction B |
|---|---|---|
| Sidebar width | `w-72` → 288 | **240** |
| Brand row | `min-h-12` → 48 | **36**. "golem" is Archivo 75% 700 at 13 px; `/ work-mode` is Martian 12 px |
| Back-to-calendar | 24 box, 14 icon | 24 box, **11** icon |
| Nav rows | `min-h-8 py-1.5`, 14 px → ~35 | **24**: py 4, line-height 16, Archivo 12.5 px 500, gap 6, px 6, 0 px between rows |
| Nav icons | 14, stroke 2 | **11**, stroke 1.5 |
| Repos / Jobs switch | segmented, 32 in a 40 well | **24** underline tabs, Archivo 12.5 px 600, with a 2 px lane line |
| "Repos" caption | 12 px mono caps, ~28 | **removed** (it is `aria-hidden` and repeats the tab) |
| Repo row | ~33 | **24**: py 4, line-height 16 |
| Chevron | 14 icon in a 32×32 button | **9** icon, stroke 2, in a **24×24** button |
| Status mark | a 12 px text glyph in a 14 px box | a **7 px** drawn mark in a **9 px** box, 5 px gap |
| Repo slug | 13 px system mono | Martian Mono **12 px** at wdth 75 |
| Question count | 12 px mono on an amber-dim fill | 12 px mono amber text **with no fill**: `?2` |
| Job sub-row | ~33, 24 indent | **24**: py 4, Archivo 12.5 px, 16 indent, with a 1 px `--wm-border` guide |
| Live job row | ~49 | **32**: title 12.5/16, repo Martian 12/14, py 1 |
| Lane switch and motion | caption, then 40 high buttons, foot ~97 | **one 28 px row**: Personal / Work as two 28 high segments (Archivo 12.5 px 600), then the motion control: a 24×14 switch drawn inside a 28 px high target that includes its "motion" label in Martian 12 px. The `nav aria-label="Lane"` stays on the segments. |
| Repo rows in view at 900 px | about 16 | **about 29** |

**Slug fit.** The slug column is about 176 px. At an assumed advance of 0.47 em, Martian Mono at wdth 75 and 12 px fits about 31 characters (about 27 with a count). That is about as many as today's 27, in a narrower sidebar. The advance is an estimate; measure it in the build.

**Status marks.** The seven shapes are the same as today's characters, drawn as inline SVG in `currentColor`. At 7 px:
- The strokes are 1.25 px.
- The review mark is a 1.25 px ring around a 2 px dot.

`StatusDot` keeps its role, `aria-label`, `title` and colour classes. It is drawn rather than set as text for the same reason as in A: a text glyph cannot go below 12 px under `readability.test.ts`. In the main pane, `StatusDot` uses 8 px marks. The inline ✓ and ✕ in the stat tiles and job answers stay text.

**Every pointer target stays at least 24 × 24.** This is the WCAG 2.5.8 minimum, and B sits exactly on it. There is nothing to spare: a row that is 24 high and touches the next one is legal, but a 22 px row would not be.

**The signal rail.**
- A 1 px line at the sidebar's inner right edge, in `--wm-rail` (85%).
- **4 px** ticks at 50%.
- The active tick is 2×8 px at 100%, with **no glow**.
- The active nav row gets the lane-dim fill and its tick.

### Phone drawer
- **Width:** `min(17rem, 80vw)`, which is 272 px at 390.
- **Rows:**
  - Nav, repo and sub-rows are **28**. That is **below today's ~33**; it is the one place B goes under today's touch size, and it stays above 24.
  - Live job rows are 36.
- **Symbols:**
  - Icons are 12, and status marks 7.
  - The close and menu buttons are 28 boxes with 14 icons.
- **Foot:** the lane switch and the motion switch share one 36 px row at the bottom.
- **The rail** runs down the drawer's right edge.
- **In view:** about 22 repo rows at 844.

### Dashboard
The dashboard is round 1's layout, unchanged, on these tokens. On black, the panels are carried by their brighter `--wm-border` edges more than by the card step.
- Desktop:
  - Header, 56.
  - A 4 × 2 stat strip with brackets.
  - Needs you (7 columns) beside Repos overview (5).
  - The usage panels.
- Phone: these stack with 16 px gutters.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| The signal rail and taps | sidebar inner edge | which lane, which row |
| A 24 px grid at 6% of the lane tone | backdrop and panel ground only | depth; text never sits on it |
| Corner brackets (8 px L, 1 px, lane tone at 80%) | stat strip and composer | marks live numbers and input |
| Focus | a 2 px `--wm-blue` outline at offset 1, **no glow** | crisp, highest contrast |
| Mono labels | machine values only | lowercase, untracked |

## Motion set (all under the toggle)
The motion set is the same as A's:
- **Rail pulse.** A 16 px segment at 100% runs down the rail in 2.4 s, once every 8 s, while a job runs.
- **Running mark.** It breathes over 1.8 s.
- **Panel entry.** 180 ms, with a 40 ms stagger.
- **Grid drift.** It drifts over 60 s.
- **Hover.** It takes 120 ms.

`[data-wm-motion="off"]` removes all of them, and the toggle defaults to off under reduced motion.

## Signature move
One `--wm-lane` variable on the frame recolours the rail, taps, selection lines, brackets and grid, so switching lanes visibly re-wires the console. A single pulse running down the rail says an agent is working.

## Waivers and profile
These are the same as in round 1. Mono labels, the fine grid and the focus line are waived on the record because the handoff asks for them. The `dark-cyber` app profile applies, and red is used only for severity.

## Style frames wanted
- **The dashboard at 1440 x 900.** Work lane, with one running job.
- **The phone drawer open at 390 x 844.** Personal lane.

**For the image model:**
- **Contrast and darkness.** The ground is true black, darker than round 1's frame A. Primary text marks are bright white and secondary marks are light grey.
- **The sidebar.** It takes **17% of the width**. Its repo rows are hairline-thin single lines barely taller than their text, packed with no space between them, so they fill the sidebar's height. The foot is a single row. Each row has a tiny status mark and a narrow mono mark.
- **Lines and light.**
  - The panels have bright, crisp 1 px edges.
  - The rail is a bright, unglowing line.
  - The ground is true black.
- **The phone drawer.** It is 70% of the width, with about 22 rows.
- **Must be absent:**
  - Any icon on a repo or job row.
  - Glow or bloom.
  - Rounded icon tiles.
  - Avatars.
  - Card-shaped rows.
  - Rows taller than about one and a half times their text.
