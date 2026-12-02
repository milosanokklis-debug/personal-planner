# Direction A (round 2): Lane signal, a step down

**Note for the owner:** Lane signal as you liked it, a step darker, with brighter text and lines, and a sidebar about a fifth smaller: thinner rows, smaller icons and status marks, about 24 repos in view instead of 16.

## What changed from round 1, in answer to the feedback
The feedback asked for three things: a little darker, more contrast and smaller sidebar elements. This brief applies each one as asked, without going further.
- **Darker:** every ground is a step below round 1. The frame (sidebar) is at 0.77x round 1's luminance, the panel at 0.76x and the card at 0.74x (in L*, about 0.5 to 0.9 lower). The card step stays (card to panel 1.032, round 1 1.045), and the brighter borders now carry most of the separation between panels.
- **More contrast:** text, secondary text and hints are brighter (subtle on card-2 goes from 5.9:1 to 7.3:1). Rules and panel edges are brighter (border on card goes from 1.16 to 1.29, the strong border from 1.39 to 1.66). The signal rail goes from 35% to 70% of the lane tone. The four status tones keep round 1's hexes, because the darker ground already raises their contrast.
- **Smaller sidebar:** it is 256 px wide instead of 288. Rows are 26 to 28 px instead of about 33 to 35 px rendered today. Icons are 12 px instead of 14 px, and the status marks are drawn 8 px instead of a 12 px text character. The full table is under Layout.
- Unchanged: the idea, the type pairing, the signature, the dashboard layout, the cyber detail set and the motion set.

## Idea (from the subject)
Work Mode has two lanes, Personal and Work. Today the lane shows only as one word and in the switch at the foot of the sidebar. Here the lane becomes the circuit the screen runs on. The accent is not a brand colour; it is the colour of the lane you are in. The sidebar's repos and live jobs hang off one vertical signal line, like taps on a bus. The ground is cool blue-black, headings are a condensed grotesk, and every machine value is in mono.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a precision instrument panel, set dense and small: thin single-line rows, small icons, tight spacing. Palette: 85% #05070A
near-black graphite, 10% #0C0F14 deep slate panel, 5% #4F9BFF signal blue (#34D08A signal green in the Personal lane)
for light sources only. Light: a single crisp line of light running vertically along the sidebar's inner edge, deep
falloff into the panels. Camera: orthographic, straight-on, no perspective, horizon not visible. Texture: a barely
visible 24 px square grid on the backdrop, no grain on panels. Physical mood: calm, exact, live.

## Palette (`--wm-*`, every pair checked)
| Token | Hex | Today | Round 1 | Role |
|---|---|---|---|---|
| `--wm-backdrop` | #020304 | #050506 | #030405 | composer and input wells, page edge |
| `--wm-frame` | #05070A | #0b0b0d | #07090C | sidebar, top bars |
| `--wm-panel` | #080A0E | #111113 | #0A0D11 | main pane ground |
| `--wm-card` | #0C0F14 | #151518 | #0F1318 | panels, stat cells |
| `--wm-card-2` | #12161D | #1c1c20 | #151B22 | hover, selected row, nested cell |
| `--wm-border` | #202833 | #242428 | #1A222B | panel edges, row rules |
| `--wm-border-strong` | #2F3A47 | #303036 | #253039 | stat-strip dividers, scrollbar |
| `--wm-field-border` | #6E7A8A | #62626c | #64707F | inputs, mic button |
| `--wm-text` | #F1F4F8 | #f2f2f3 | #E8EDF3 | body and headings |
| `--wm-muted` | #B6BFCB | #a3a3ab | #A6B0BD | secondary text, idle nav labels |
| `--wm-subtle` | #9AA5B3 | #8e8e98 | #8D98A6 | hints, placeholders, timestamps |
| `--wm-blue` | #4F9BFF | #3d95ff | #4F9BFF | Work lane, review state, links, focus ring |
| `--wm-green` | #34D08A | #22c55e | #34D08A | Personal lane, running state |
| `--wm-amber` | #F3B53F | #f5b301 | #F3B53F | needs you, questions |
| `--wm-red` | #FF7366 | #f4685a | #FF7366 | failed, HELPMEE, cancel |
| `--wm-*-dim` | the tone at `/ 0.13` | `/ 0.12`-`0.14` | `/ 0.13` | status tints, active nav fill |
| `--wm-dot-off` | #1A2029 | #1e1e22 | (not set) | empty meter cell (no component uses it today; kept so the token set stays whole) |
| new `--wm-lane` | `var(--wm-blue)` or `var(--wm-green)` | | | set on the frame per lane; the only accent |
| new `--wm-lane-dim` | `var(--wm-blue-dim)` or `var(--wm-green-dim)` | | | active nav fill |
| new `--wm-rail` | the lane tone at `/ 0.70` | | `/ 0.35` | the signal rail |
| new `--wm-grid` | `rgb(79 155 255 / 0.06)`, or `rgb(52 208 138 / 0.06)` in the Personal lane | | | backdrop grid lines |

**Contrast.** 72 pairs were computed with `contrast.test.ts`'s own formula (the script is
`<work>/scratch/contrast-r2.mjs` and the list is `pairs-A.txt`). They include every pair the test checks, plus the rail, the grid, the
active nav fill and frame text on green. All pass.
- Text pairs (4.5:1 floor). Text on card 17.4:1 (round 1 15.8). Muted on card-2 9.8:1 (round 1 7.9). Subtle on card-2 7.3:1 (round 1 5.9).
- The lowest text pair is blue on its dim tint over card-2, at 5.33:1 (today 4.66, round 1 5.05).
- Active nav fills. Text on the lane-dim fill over the frame is 15.8:1 in blue and 15.2:1 in green. Muted on the same fill is 9.4:1 and 9.1:1.
- Frame text on solid blue 7.2:1, on solid green 10.1:1.
- Edges (3:1 floor). The field border is 4.4:1 to 4.7:1 on backdrop, panel, frame and card. `border-wm-amber/60` and `border-wm-red/80` are 4.3:1 or more on panel, frame and card.
- The rail on the frame is 3.9:1 in blue and 5.3:1 in green. It is decorative, but it clears 3:1 anyway.
- The grid. Subtle text over the brightest grid pixel is 7.5:1 in blue and 7.4:1 in green.
- The Northlane `danger`, `success` and `accent` pairs over the new `wm-card` still pass.
- Surfaces are separated mainly by their borders (border on card 1.29) and by the card step (1.032).

Tokens are plain `#rrggbb` or `rgb(r g b / a)` in the first `:root` block, because that is all the test parses. `--wm-lane` and `--wm-rail` are set on the frame.

## Type
- **UI and headings: Archivo**, the variable font with `wght` and `wdth` axes (`next/font/google` `Archivo`, `axes: ["wdth"]`). Headings are set at `font-stretch: 75%`, weight 650. Body is at 100% width, 400. Buttons are 500.
- **Machine values: Martian Mono** (`Martian_Mono`, `axes: ["wdth"]`), at `wdth` 87.5 and weight 400. It is used for repo slugs, job ids, times, counts, token figures and status words. Lowercase, untracked, `tabular-nums`.
- Same pairing and provenance as round 1: the taste engine's app sheet, `data-terminal`, seed 798077632. Both families are OFL and are scoped to the Work Mode layout.
- Scale (px): 12 label, 12.5 mono value, 13 sidebar label, 14.5 body, 16 panel title, 22 page title, 34 stat figure.
- Round 1's 11.5 px label is raised to 12, because `readability.test.ts` holds Work Mode text at 12 px or more.

## Layout

### Sidebar sizes: today against this direction (desktop)
Today's rendered heights are computed from the classes, not measured. The shell sets `text-sm leading-relaxed` (14 px / 1.625), so most rows render taller than their `min-h-8`.

| Element | Today (classes → rendered) | Direction A |
|---|---|---|
| Sidebar width | `w-72` → 288 | **256** |
| Brand row | `min-h-12` → 48 | **40**; "golem" Archivo 75% 700 14 px, `/ work-mode` Martian 12 px subtle |
| Back-to-calendar | 24 box, 14 icon | 24 box, **12** icon |
| Nav rows (Dashboard, Console, New job) | `min-h-8 py-1.5`, 14 px text → ~35 | **28**: py 6, line-height 16, Archivo 13 px 500, gap 8, px 8, 2 px between rows |
| Nav icons | `size-3.5` → 14, stroke 2 | **12**, stroke 1.75 |
| Repos / Jobs switch | segmented, 32 buttons in a 40 well | **28**: two underline tabs, Archivo 13 px 600, a 2 px lane line under the active one |
| "Repos" caption above the list | 12 px mono caps, ~28 with padding | **removed**. It is `aria-hidden` and repeats the tab, so this saves 28 px. |
| Repo row | chevron 32×32 + link `min-h-8 py-1.5`, 13 px → ~33 | **26**: py 5, line-height 16 |
| Chevron | 14 icon in a 32×32 button | **10** icon, stroke 2, in a **24×26** button (the target stays at least 24) |
| Status mark | a 12 px text glyph in a 14 px box (the visible mark is about 9-10 px) | an **8 px** drawn mark in a **10 px** box, 6 px gap |
| Repo slug | 13 px system mono | Martian Mono **12.5 px** at wdth 87.5 |
| Question count | 12 px mono, px 6, amber-dim fill | 12 px mono, **16 high, px 4**, amber-dim fill |
| Job sub-row (under an open repo) | `min-h-8 py-1.5`, 13 px, 24 indent → ~33 | **24**: py 4, Archivo 13 px, 20 indent with a 1 px `--wm-border` guide |
| Live job row (Jobs view) | two lines, 13 + 12 px → ~49 | **36**: title Archivo 13/16, repo Martian 12/14, py 3 |
| Lane switch (foot) | "Lane" caption + 40 high buttons in a 48 well → foot ~97 | **32** high buttons, Archivo 13 px 600, with no visible caption. The `nav` keeps `aria-label="Lane"`. |
| Motion toggle (new) | none | **28** row: "Motion" Archivo 13 px, a 28×16 switch drawn inside it, "on" or "off" in Martian 12 px. The whole 28 px row is the switch's target |
| Repo rows in view at 900 px | about 16 | **about 24** |

**Slug fit.** The slug column is about 188 px, or about 164 px with a question count. At an assumed advance of 0.56 em, about 26 characters fit (23 with a count); today about 27 fit. Slugs keep the full `owner/repo` text, truncate at the end and carry a `title`. The advance is an estimate; measure it in the build.

**Status marks.** These are the same seven shapes as today's characters, drawn as inline SVG in `currentColor`:
- Needs you: a diamond.
- Running: a half-filled circle.
- In review: a ring with a dot.
- Idle: a ring.
- Done: a check.
- Failed: a cross.
- Cancelled: a slashed ring.

Strokes are 1.25 px. `StatusDot` keeps `role="img"`, the `aria-label`, the `title` and the colour classes. The marks are drawn because a text glyph cannot go below 12 px under `readability.test.ts`, and because the glyph falls back to a system font whose size nobody controls. `status-dot.test.tsx` still passes: cancelled is not "✕" and not red. The marks are 8 px wherever `StatusDot` appears, in the main pane too. The inline ✓ and ✕ in the stat tiles and job answers stay text.

**Desktop order, top to bottom:**
1. The brand row.
2. The three nav rows.
3. The Repos / Jobs tabs.
4. The list, which scrolls.
5. The foot, pinned: the motion row, then the lane switch.

The active nav row gets the `--wm-lane-dim` fill, text in `--wm-text` and its tap on the rail.

**The signal rail.**
- A 1 px line at the sidebar's inner right edge in `--wm-rail` (70%).
- Every repo row has a **6 px** tick from the rail at 35%.
- The active row's tick is 2×10 px at 100%, with a 4 px glow at 40%.

### Phone drawer
The drawer is `min(18rem, 82vw)`, which is 288 px at 390 (today `min(20rem, 85vw)`, 320).

| Element | Size |
|---|---|
| Nav and repo rows | 32, which is today's class minimum (about 33 to 35 rendered) |
| Job sub-rows | 32 |
| Live job rows | 40 |
| Icons | 12 |
| Status marks | 8 |
| Close and menu buttons | 32, with a 14 px icon (today 16) |
| Motion row | 32 |
| Lane switch | 36, pinned at the foot, so both sit within thumb reach |

- The rail runs down the drawer's right edge.
- About 17 repo rows are in view at 844.
- The top bar is 48 px: the menu button, then `work-mode`, then the lane word in the lane colour.

### Dashboard, desktop
This is unchanged from round 1. It uses 24 px gutters and 12 columns.
1. Header (56 px): the lane word in its colour, then "dashboard", in Archivo 75% 22 px.
2. Lane statistics: a full-width strip of 4 × 2 cells, with corner brackets and 1 px `--wm-border-strong` dividers.
   - Figures are Archivo 75% 34 px.
   - Labels are 12 px, in sentence case.
   - Last 7 days spans 2 cells.
3. Needs you (7 columns) beside Repos overview (5 columns).
4. Usage panels across the full width: the per-PC meters, then Token use, Agents and Pull requests in 2 columns.

### Dashboard, phone
- The header is 48 px.
- The stats are a 2-column grid, with Last 7 days across the full width.
- Below them, stacked with 16 px gutters: Needs you, Repos overview, then the usage panels.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| The signal rail and taps | sidebar inner edge | shows which lane you are in and which row is open |
| A 24 px grid at 6% of the lane tone | backdrop and panel ground only, never inside cards | depth behind the panels; text never sits on it |
| Corner brackets (8 px L, 1 px, lane tone at 60%) | stat strip and composer | marks the two places that carry live numbers and input |
| Hairline glow on focus | a 2 px `--wm-blue` outline plus a 4 px glow at 25% | focus visible at a glance |
| Mono labels | machine values only | lowercase, untracked |

## Motion set (all under the toggle; `[data-wm-motion="off"]` removes every one)
- **Rail pulse.** A 24 px lane-colour segment travels down the rail in 2.4 s, `cubic-bezier(.45,0,.2,1)`. It runs once every 8 s, only while a job is running.
- **Running mark.** Breathes from opacity 1 to 0.55 and back, 1.8 s, ease-in-out.
- **Panel entry.** Opacity 0 to 1 and `translateY(6px)` to 0, 180 ms, `cubic-bezier(.2,.7,.2,1)`, with a 40 ms stagger across at most 6 panels. Content is visible with no script.
- **Grid drift.** `translate3d(24px, 24px, 0)` over 60 s, linear.
- **Hover.** The row fill and the tick brightness change in 120 ms. Focus appears instantly.
- **The toggle.** It is stored in localStorage and defaults to off under `prefers-reduced-motion: reduce`. When off, `animation: none` and `transition-duration: 0s` apply, and the rail stays, without its pulse.

## Signature move
The lane is the accent. One `--wm-lane` variable, set on the frame, recolours the rail, the taps, the selection lines, the brackets and the grid, so switching lanes visibly re-wires the console. A single pulse running down the rail says an agent is working.

## Waivers and profile
These are as in round 1.
- The handoff asks for mono labels, a fine grid and a hairline glow, so those bans are waived on the record. Each has the one job listed above.
- The `dark-cyber` profile applies in its app form, with no hero plate. Red is for severity only.

## Style frames wanted
- **The dashboard at 1440 x 900**, in the Work lane, with one running job.
- **The phone drawer open at 390 x 844**, in the Personal lane (green rail).

Describe the sidebar to the image model in image terms.

**Contrast and darkness, both frames**
- The ground is visibly darker than round 1's frame A.
- Primary text marks are near white, and secondary marks are light grey, not mid-slate bars.
- Panel edges are clearly visible 1 px lines.
- The rail is a crisp line with a small soft glow on the active tick only.

**Desktop sidebar**
- It takes 18% of the frame's width.
- Its repo rows are thin single lines, each only about one and a half times as tall as its text, so the list fills most of the sidebar's height (about 24 rows).
- Each row has a tiny coloured status mark and one short mono mark.
- The three nav rows have icons no taller than the text's capitals.

**Phone drawer**
- It covers 74% of the width.
- Its rows are a little taller than the desktop rows. The foot has two rows: a motion row and the lane switch.

**Must be absent**
- An icon on any repo or job row. This is the round-1 phone frame's mistake: the brief never had them.
- Rows taller than about twice their text.
- Large rounded icon tiles.
- Avatars.
- Card-shaped rows.
