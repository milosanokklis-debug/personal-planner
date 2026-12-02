# Direction A: Lane signal

**Note for the owner:** the lane you are in colours the whole console: Work runs on a blue signal line, Personal on a green one, and a faint pulse runs down the sidebar while an agent is working.

## Idea (from the subject)
Work Mode has two lanes, Personal and Work, and today the lane only shows in one word and the switch at the foot of
the sidebar. Here the lane becomes the circuit the screen runs on: the accent is not a brand colour but the colour
of the lane you are in, and the sidebar's repos and live jobs hang off one vertical signal line like taps on a bus.
Cool blue-black ground, condensed grotesk, mono for every machine value.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a precision instrument panel. Palette: 85% #07090C blue-black graphite, 10% #0F1318 cool slate
panel, 5% #4F9BFF signal blue (#34D08A signal green in the Personal lane) for light sources only. Light: a single
line of light running vertically along the sidebar's inner edge, deep falloff into the panels. Camera: orthographic, straight-on, no perspective, horizon not visible.
Texture: a barely visible 24 px square grid on the backdrop, no grain on panels. Physical mood: calm, exact, live.

## Palette (`--wm-*`, every pair checked)
| Token | Hex | Role |
|---|---|---|
| `--wm-backdrop` | #030405 | composer and input wells, page edge |
| `--wm-frame` | #07090C | sidebar, top bars |
| `--wm-panel` | #0A0D11 | main pane ground |
| `--wm-card` | #0F1318 | panels, stat cells |
| `--wm-card-2` | #151B22 | hover, selected row, nested cell |
| `--wm-border` | #1A222B | panel edges, row rules |
| `--wm-border-strong` | #253039 | stat-strip dividers, scrollbar |
| `--wm-field-border` | #64707F | inputs, mic button (3:1 on backdrop, panel, frame, card) |
| `--wm-text` | #E8EDF3 | body and headings |
| `--wm-muted` | #A6B0BD | secondary text |
| `--wm-subtle` | #8D98A6 | hints, placeholders, timestamps |
| `--wm-blue` | #4F9BFF | Work lane, review state, links, focus ring |
| `--wm-green` | #34D08A | Personal lane, running state |
| `--wm-amber` | #F3B53F | needs you, questions |
| `--wm-red` | #FF7366 | failed, HELPMEE, cancel |
| `--wm-*-dim` | the tone at `/ 0.13` | status tints |
| new `--wm-lane` | `var(--wm-blue)` or `var(--wm-green)` | set on the frame per lane; the only accent |
| new `--wm-lane-dim` | the lane tone at `/ 0.13` | active nav fill, selected tab |
| new `--wm-grid` | `rgb(79 155 255 / 0.06)`, and `rgb(52 208 138 / 0.06)` under the Personal lane | backdrop grid lines in the lane tone, set with `--wm-lane` |

Every surface is darker than today's token of the same name (relative luminance 0.69x to 0.90x of today's value), as the handoff asks.
Contrast (computed with the repo test's own formula, 96 pairs, all pass): text 15.8:1 on card; subtle 5.9:1 on
card-2 (lowest text pair); every tone on its dim tint over card, card-2, panel and frame at 4.5:1 or more; frame text
on solid blue 7.1:1 and on solid green 10.0:1; field border 3.7:1 or more on backdrop, panel, frame and card;
`border-wm-amber/60` and `border-wm-red/80` 3:1 or more on panel, frame and card; Northlane `danger`, `success` and
`accent` still pass over the new `wm-card`. Text stays 4.5:1 over the brightest grid pixel. Tokens are plain
`#rrggbb` or `rgb(r g b / a)` in the first `:root` block, because that is all `contrast.test.ts` parses; `--wm-lane`
is a `var()` and is set on the frame, not tested as a colour of its own (its two values are).

## Type
- **UI and headings: Archivo** (variable, axes `wght` 100-900 and `wdth` 62-125; `next/font/google` name `Archivo`,
  `axes: ["wdth"]`). Headings at `font-stretch: 75%`, weight 650, tracking -0.01em; body at 100% width, 400, 14.5px /
  1.5; buttons 500.
- **Machine values: Martian Mono** (variable, `wght` 100-800, `wdth` 75-112.5; name `Martian_Mono`, `axes: ["wdth"]`),
  at `wdth` 87.5, weight 400, 12.5-13px: repo slugs, job ids, step n/m, times, counts, token figures, status words.
  Lowercase, untracked, `tabular-nums`.
- Provenance (selected from the engines' lists; kit-design has no pairing tool): the taste engine's app sheet (`draw.mjs --app --kind devtools`, style `data-terminal`, seed 798077632) set
  "every figure in a monospace, text in a grotesk"; the grotesk is the library's `archivo-compressed` system (one
  variable family narrowed for heads, normal width for text), the mono swapped from the sheet's IBM Plex Mono to
  Martian Mono for its width axis, which matches Archivo's narrow heads. Declared deviation: Martian Mono is on
  neither engine's list (the fallback within the lists is JetBrains Mono). Both OFL (google/fonts `ofl/archivo`,
  `ofl/martianmono`), both present in next 16.4.6 `font-data.json`. Scoped as CSS variables on the Work Mode layout
  only.
- Scale (px): 11.5 label, 13 mono value, 14.5 body, 16 panel title (Archivo 75% 650), 22 page title, 34 stat figure
  (Archivo 75% 600, tabular).

## Layout
**Sidebar, desktop (288 px, `--wm-frame`).**
- Brand row (48 px): back-to-calendar arrow, `golem` in Archivo 75% 700, `/ work-mode` in mono subtle.
- Nav (Dashboard, Console, New job): 32 px rows. The active row gets `--wm-lane-dim` fill, text in `--wm-text` and a
  2 px tap on the rail (below).
- Sidebar view (Repos / Jobs): two underline tabs, a 2 px lane-colour line exactly as wide as the label. Replaces
  today's filled segmented control; same buttons and `aria-pressed`.
- Repos or Live jobs list: each repo row keeps its chevron, status glyph, mono slug and amber question count.
- **The signal rail:** a 1 px line at the sidebar's inner right edge in `--wm-lane` at 35%. Every repo row has an 8 px
  horizontal tick from the rail at 20%. The active row's tick is 2 px at 100%, with a 6 px glow.
- Foot (pinned): the lane switch (Personal / Work, 40 px, the active lane filled with its dim tint and bordered in its
  tone, as now), then a motion row: a 32 px switch labelled "Motion" with "on" or "off" in mono.

**Phone drawer (`min(20rem, 85vw)`).** The same column with the close button top right. The rail runs down the
drawer's right edge. The motion row sits directly above the lane switch so both are within thumb reach. The top bar
(48 px) shows the menu button, then `work-mode ·` and the lane word in the lane colour.

**Dashboard, desktop (main pane, 24 px gutters, 12 columns).**
1. Header (56 px): the lane word in its colour, then "dashboard", in Archivo 75% 22 px (the h1 text is unchanged).
   Nothing on the right; the lane switch lives in the sidebar.
2. Lane statistics: one full-width strip with corner brackets, 1 px `--wm-border-strong` dividers, 4 x 2 cells.
   Figures are Archivo 75% 34 px and labels 11.5 px in sentence case. Last 7 days spans 2 cells.
3. Needs you (7 columns) beside Repos overview (5 columns).
4. Usage panels full width: per-PC meters, then Token use, Agents and Pull requests in a 2-column grid.

**Dashboard, phone.** Header 48 px, then stats as a 2-column grid (Last 7 days full width), Needs you, Repos
overview, then the usage panels, all stacked with 16 px gutters. The brackets stay on the stat strip only.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| The signal rail and taps | sidebar inner edge | shows which lane you are in and which row is open |
| 24 px grid at 6% lane tone | backdrop and panel ground only, never inside cards | depth behind the panels; text never sits on it |
| Corner brackets (8 px L, 1 px, lane tone at 50%) | stat strip and the composer | marks the two places that carry live numbers and input |
| Hairline glow on focus and active | focus: 2 px `--wm-blue` outline plus a 6 px glow at 25%; active nav: the tap | focus visible at a glance |
| Mono labels | machine values only | lowercase, untracked; never for headings or sentences |

## Motion set (all under the toggle; `[data-wm-motion="off"]` removes every one)
- Rail pulse: a 32 px lane-colour segment travels down the rail, 2.4 s, `cubic-bezier(.45,0,.2,1)`, once every 8 s,
  only while the board has a running job.
- Running glyph breathe: opacity 1 to 0.55 and back, 1.8 s, ease-in-out, infinite.
- Panel entry: opacity 0 to 1 and `translateY(6px)` to 0, 180 ms, `cubic-bezier(.2,.7,.2,1)`, 40 ms stagger, at most 6
  panels, once per navigation. Content is visible with no script.
- Grid drift: the grid layer (a fixed, oversized pseudo-element) moves `translate3d(24px, 24px, 0)` over 60 s, linear,
  infinite. Transform only.
- Hover: row fill and tick brightness, 120 ms. Focus appears instantly.
- The toggle defaults to off under `prefers-reduced-motion: reduce`, is stored in localStorage and sets
  `data-wm-motion` on the frame. When off, `animation: none` and `transition-duration: 0s`, and the rail still shows,
  without the pulse.

## Signature move
The lane is the accent: one `--wm-lane` variable, set on the frame, recolours the rail, the taps, the selection lines,
the brackets and the grid, so switching lanes visibly re-wires the console. A single pulse running down the rail
says an agent is working.

## Waivers and profile
- The handoff asks for mono labels, a fine grid and a hairline glow, so those taste and Hallmark bans are waived here,
  on the record. Mono stays lowercase and untracked and is used only for machine values. The grid and the glow each
  have the one job listed above.
- The `dark-cyber` profile applies in its app form, with no hero plate: L1 is the tinted base, L2 the grid and the
  rail, L3 the focus glow, L5 the live stats and meters, L7 the hover and the pulse. Red is kept for severity only.

## Style frames wanted
The dashboard at 1440 x 900 with the sidebar in the Work lane and one running job, and the phone drawer open at 390 x
844 in the Personal lane (green rail).
