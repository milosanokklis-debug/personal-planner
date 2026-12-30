# Work Mode: design spec (Lane signal, split rail)

Scope: every page under `src/app/(work-mode)/ops/work-mode/` and the components in `src/components/work-mode/`.
The planner, the calendar, the `(app)` sidebar and the Northlane tokens and fonts do not change. One deliberate side effect:
`/ops/jobs` and a job's ops page (`.ops-dark`, `stat-tiles.tsx` in its default variant, the attachment picker's `wm`
tone) already read the `--wm-*` values, so they get the new, darker values too. They gain no fonts, no lane aliases and
no effects. `/calendar` must be pixel-identical before and after.
This is a restyle. Every prop, handler, route, aria label, role, test id and piece of visible copy stays as it is.

## 0. Brief, pick and reference role

**What we make.** Work Mode, the owner's console for coding jobs in two lanes (Personal and Work), made darker and
more professional. It gets subtle CSS-only cyber details, a new type pairing scoped to Work Mode, and subtle
animations. A sidebar toggle switches every animation off.

**The pick.**
- **Picked:** round 2, direction **C**, "Lane signal, split rail". The brief is `<work>/directions/r2/C.md` and the
  frames are `<work>/frames/r2/c-frame.png` (dashboard, 1440, Work lane) and `c-phone.png` (drawer, 390, Personal lane).
- **The owner's note, verbatim:** "C is literally perfect, use this".
- **Lineage:** round 2 revised round 1's direction A (Lane signal). The owner's round-1 feedback was: "A is amazing
  for style, can you make a version of that for me to review which is a little bit darker with more contrast, and
  has smaller elements and symbols on the left sidebar?" C keeps A's darker palette and higher contrast. It makes the
  sidebar smaller by splitting it into a 56 px icon rail and a 224 px list column.
- **Not taken, round 2 A ("as you asked"):** one 256 px column, rows 26 to 28 px, the motion row and lane switch
  stacked at the foot.
- **Not taken, round 2 B ("as far as it goes"):** a true-black ground, the brightest text and edges, a 240 px column
  with 24 px rows, and no glow anywhere.

**Reference role.** There is no reference site (`refs/none`). The language comes from the subject itself: its two
lanes, its repos and live jobs, and its machine values.

**Frame against brief.** The frames are moods from an image model, and their text is placeholder marks. Where a frame
and the brief disagree, the brief wins:
- The desktop frame shows rail icons without labels. The brief and the owner's round-2 comment say each rail item has
  a 12 px label under its icon. **Labels stay.**
- The frame shows four stat cells and two line charts. The app has seven stat tiles and no charts. **Build the seven
  tiles in a 4 × 2 strip and invent no charts.** The usage panels keep their real meters and tables.
- The frame shows a tab strip across the top of the main pane. There is none; the page header is the h1.
- The phone frame shows a home icon, a person icon and others. The rail holds exactly the items listed in §5.

## 1. Signature move

**One sentence.** One `--wm-lane` value, set on the frame, recolours the signal rail, its taps, the active rail bar,
the selection fills, the corner brackets and the grid, so switching lanes at the rail's foot visibly re-wires the
console, and one pulse running down the signal rail says an agent is working.

**Why it works for this subject.** The lane is the one thing every Work Mode screen is about. Today it shows only as a
coloured word and a switch. Making it the circuit the screen runs on turns a filter into the identity, and the pulse
turns "a job is running" into something you see without reading.

**Exact construction.**
- **The frame.** WorkShell's root `div` carries `data-wm-frame`, `data-wm-lane="work|personal"`,
  `data-wm-motion="on|off"` and `data-wm-live="true|false"`. The CSS in §3 maps `data-wm-lane` to the `--wm-lane*`
  aliases.
- **The signal rail.** An `aria-hidden`, `pointer-events-none` span in the list column: `absolute top-10 bottom-0
  right-0 w-px bg-wm-rail`, with a static `box-shadow: 0 0 4px var(--wm-glow), 0 0 10px var(--wm-glow)`. It is the lane tone at 90%, and
  starts under the 40 px header on desktop.
- **Taps.** Each list row's `::after`: `right: 0; top: 50%; width: 8px; height: 1px; background: var(--wm-tick)`
  (80%).
- **The active tap.** The row with `aria-current="page"` (or the active repo): `width: 12px; height: 2px;
  margin-top: -1px; background: var(--wm-lane); box-shadow: 0 0 4px var(--wm-glow)` (glow at 40%).
- **The pulse.** A second span over the rail, full height, `overflow: hidden`. Its full-height child carries a 24 px
  lane segment at its bottom edge and is translated through the column (construction in §6). It runs only when
  `[data-wm-motion="on"][data-wm-live="true"]` (see §6).
- **`data-wm-live`** is `true` when `board?.repos.some(r => r.status === "running")`.

## 2. Supporting traits (ranked, testable)

1. **A two-column sidebar, 280 px in all on desktop:**
   - an icon rail, 56 px, on `--wm-backdrop`;
   - a 1 px `--wm-border` between the columns;
   - a list column, 224 px, on `--wm-frame`.
   The list starts 40 px from the top and runs to the bottom.
2. **The active rail item:** a `--wm-lane-dim` fill, a 2 × 100% `--wm-lane` bar on the rail's left edge, the icon in
   `--wm-lane` and the label in `--wm-text`. Idle items are `--wm-muted`. Each column has exactly one indicator: the
   bar in the rail, the tap in the list.
3. **Every machine value is Martian Mono:** slugs, ids, times, counts, state words, token figures. It is lowercase as
   the data gives it, untracked and `tabular-nums`. Every sentence, heading, label and button is Archivo. No tracked
   capitals anywhere: the existing `uppercase tracking-*` classes go.
4. **Status marks are drawn SVG,** 8 px in a 10 px box, in seven shapes (§7). No text glyph is used as a status mark.
5. **Panels are flat `--wm-card` plates** with a 1 px `--wm-border` edge and a 2 px radius. There is no shadow at rest
   and no card inside a card. The stat strip and the composers carry corner brackets.
6. **A 24 px grid of 1 px lines at 6% of the lane tone** lies on the main pane's ground (`--wm-panel`). It never shows
   inside a panel, because panels are opaque.
7. **Focus:** a 2 px `--wm-blue` outline plus `box-shadow: 0 0 4px 1px var(--wm-focus-glow)`. It appears instantly and
   is never animated.

## 3. Tokens

The token rules come from two tests:
- `tests/work-mode/contrast.test.ts` reads only the **first** `:root` block, up to its first `}`. It parses only
  `#rrggbb` and `rgb(r g b / a)`. So every colour below, including each alpha variant, goes into that block as a
  literal.
- `tests/work-mode/scrollbar.test.ts` scans from `.wm-scroll,` to the end of `globals.css`. That tail may hold no hex,
  no `rgb(`/`rgba(` and no `hsl`, and every `background:` in it must be `transparent` or `var(--wm-…)`.

So the CSS is placed like this:
- New colours go in `:root`.
- New Work Mode rules (lane aliases, grid, brackets, rail, keyframes, the motion gate) go in **one block placed
  between the `.ops-dark` rules and `.wm-scroll,`**.
- Those rules use only `var(--wm-*)` colours, and use `background-image`/`background-color` rather than the
  `background:` shorthand.
- No colour literal appears anywhere else, in CSS or in TSX.

### 3a. `:root` (replace the `--wm-*` lines; Northlane lines untouched)
```css
  /* Work mode (scoped names, used only under /ops/work-mode and .ops-dark). Round 2 C. */
  --wm-backdrop: #020304;      /* icon rail, composer and input wells */
  --wm-frame: #05070A;         /* list column, top bars, composer foot */
  --wm-panel: #080A0E;         /* main pane ground (carries the grid) */
  --wm-card: #0C0F14;          /* panels, stat cells, hover fill */
  --wm-card-2: #12161D;        /* nested cell, chips, meter track */
  --wm-border: #202833;        /* panel edges, row rules, column divider */
  --wm-border-strong: #2F3A47; /* stat-strip dividers, button edges, scrollbar */
  --wm-field-border: #6E7A8A;  /* inputs, mic and attach buttons */
  --wm-text: #F1F4F8;
  --wm-muted: #B6BFCB;
  --wm-subtle: #9AA5B3;
  --wm-blue: #4F9BFF;          /* Work lane, review, links, focus */
  --wm-blue-dim: rgb(79 155 255 / 0.13);
  --wm-green: #34D08A;         /* Personal lane, running */
  --wm-green-dim: rgb(52 208 138 / 0.13);
  --wm-amber: #F3B53F;         /* needs you, questions */
  --wm-amber-dim: rgb(243 181 63 / 0.13);
  --wm-red: #FF7366;           /* failed, HELPMEE, cancel */
  --wm-red-dim: rgb(255 115 102 / 0.13);
  --wm-dot-off: #1A2029;
  /* new: per-lane alpha variants (literal, so the contrast test can read them) */
  --wm-blue-rail: rgb(79 155 255 / 0.9);
  --wm-green-rail: rgb(52 208 138 / 0.9);
  --wm-blue-tick: rgb(79 155 255 / 0.8);
  --wm-green-tick: rgb(52 208 138 / 0.8);
  --wm-blue-grid: rgb(79 155 255 / 0.06);
  --wm-green-grid: rgb(52 208 138 / 0.06);
  --wm-blue-bracket: rgb(79 155 255 / 0.6);
  --wm-green-bracket: rgb(52 208 138 / 0.6);
  --wm-blue-glow: rgb(79 155 255 / 0.4);
  --wm-green-glow: rgb(52 208 138 / 0.4);
  --wm-focus-glow: rgb(79 155 255 / 0.25);
  --wm-scrim: rgb(2 3 4 / 0.75);           /* drawer backdrop (replaces bg-black/60) */
  /* new: motion */
  --wm-dur-hover: 120ms;
  --wm-dur-enter: 180ms;
  --wm-stagger: 40ms;
  --wm-ease-enter: cubic-bezier(0.2, 0.7, 0.2, 1);
  --wm-ease-pulse: cubic-bezier(0.45, 0, 0.2, 1);
```

### 3b. The lane aliases (in the Work Mode block, not `:root`)
```css
[data-wm-frame][data-wm-lane="work"] {
  --wm-lane: var(--wm-blue); --wm-lane-dim: var(--wm-blue-dim); --wm-rail: var(--wm-blue-rail);
  --wm-tick: var(--wm-blue-tick); --wm-grid: var(--wm-blue-grid); --wm-bracket: var(--wm-blue-bracket); --wm-glow: var(--wm-blue-glow);
}
[data-wm-frame][data-wm-lane="personal"] { /* the same, with --wm-green-* */ }
```
`loading.tsx` has no lane. Its frame skeleton uses `--wm-border-strong` where a lane tone would go.

### 3c. `@theme inline` additions
```css
  --color-wm-lane: var(--wm-lane);   --color-wm-lane-dim: var(--wm-lane-dim);
  --color-wm-rail: var(--wm-rail);   --color-wm-tick: var(--wm-tick);
  --color-wm-bracket: var(--wm-bracket); --color-wm-scrim: var(--wm-scrim);
  --font-wm-sans: var(--wm-font-sans), ui-sans-serif, system-ui, sans-serif;
  --font-wm-mono: var(--wm-font-mono), ui-monospace, monospace;
```
`ui-sans-serif` and `system-ui` are only fallbacks. Archivo always loads.

### 3d. Sizes, radii, layers
| Token / class | Value | Use |
|---|---|---|
| radius | 2 px (`rounded-tile`, which exists) | panels, rows, chips, buttons, inputs, rail items. No other radius in Work Mode. |
| rule | 1 px | every edge, divider, guide and tick |
| rail | 56 px (`w-14`) | the icon column |
| list column | 224 px desktop (`w-56`); 264 px in the drawer | |
| page gutter | 24 px desktop (`px-6`), 16 px under `md` (`px-4`) | main pane |
| panel gap | 16 px (`gap-4`) | between panels |
| z-layers | grid 0, content 1, sticky headers 10, rail pulse 2 (inside the list column), drawer 40, skip link 50 | |

The repo overrides some Tailwind sizes in `globals.css`: `text-sm` is **12.5 px**, `text-lg` is 15 px, `text-2xl` is
24 px, `text-body` is 14.5 px and `text-xs` is 12 px. Use the classes in §4's table exactly, and do not edit the
app-wide scale.

### 3e. Contrast: pairs to add to `contrast.test.ts` (add only; never relax)
Computed with the test's own formula (`<work>/scratch/contrast-r2.mjs` and `contrast-c.mjs`). Every existing pair
passes with these tokens. The lowest text pair is blue on its dim tint over card-2, at 5.33:1.

| New pair | Blue (Work) | Green (Personal) | Floor |
|---|---|---|---|
| `wm-text` on `wm-*-dim` over `wm-backdrop` (active rail label) | 16.37 | 15.81 | 4.5 |
| `wm-muted` on `wm-*-dim` over `wm-backdrop` | 9.72 | 9.39 | 4.5 |
| the tone on `wm-*-dim` over `wm-backdrop` (active lane word, active rail icon) | 6.42 | 8.75 | 4.5 |
| `wm-text` on `wm-*-dim` over `wm-frame` (active list row) | 15.83 | 15.24 | 4.5 |
| `wm-*-rail` over `wm-frame` | 5.94 | 8.26 | 3 |
| `wm-*-bracket` over `wm-panel` and over `wm-frame` (the brackets sit outside the strip and the composer) | 3.16 / 3.16 | 4.10 / 4.10 | 3 |
| `wm-subtle` over `wm-*-grid` over `wm-panel` (the brightest grid pixel) | 7.48 | 7.38 | 4.5 |

For reference (already tested): `wm-muted` on `wm-backdrop` is 11.11, `wm-subtle` on `wm-backdrop` 8.26, `wm-text`
on `wm-card` 17.40 and the field border on `wm-card` 4.40. Taps at 80% over `wm-frame` (4.86 and 6.65) and the column divider (1.39)
are decorative and are not tested as UI edges.

## 4. Type

| Role | Family | Settings |
|---|---|---|
| UI, headings, labels, buttons, sentences | **Archivo** (variable: `wght` 100-900, `wdth` 62-125) | body `font-stretch: 100%`, 400; headings `75%`, 650; rail labels `75%`, 500; buttons 500 |
| Machine values | **Martian Mono** (variable: `wght` 100-800, `wdth` 75-112.5) | weight 400; `font-stretch: 87.5%` in general; **`75%` for slugs in the list column**; `font-variant-numeric: tabular-nums` |

**Loading.** In `src/app/(work-mode)/ops/work-mode/layout.tsx` only, never in `src/app/layout.tsx`:
```ts
import { Archivo, Martian_Mono } from "next/font/google";
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-sans", display: "swap" });
const martian = Martian_Mono({ subsets: ["latin"], axes: ["wdth"], variable: "--wm-font-mono", display: "swap" });
// root div: className={`${archivo.variable} ${martian.variable} wm-scroll wm-root font-wm-sans h-dvh bg-wm-backdrop text-wm-text [color-scheme:dark]`}
```
In the Work Mode block, `.wm-root { --font-mono: var(--wm-font-mono), ui-monospace, monospace; }` points every leftover `font-mono` (for
example in the attachment picker) at Martian. New code uses `font-wm-mono` and `font-wm-sans`. Read
`node_modules/next/dist/docs/01-app/03-api-reference/02-components/font.md` first, as `AGENTS.md` requires.

**Width axis.** Verify in the built CSS that the generated `@font-face` declares a `font-stretch` range. If it does
not, set the width with `font-variation-settings: "wdth" 75` (or 87.5) on the same selectors.

**Provenance and licence.**
- Both families are SIL Open Font License 1.1 (`ofl/archivo`, `ofl/martianmono` in google/fonts). Both are listed in
  next 16.4.6's `font-data.json` with their `wdth` axes.
- The pairing came from the taste engine's app sheet (`draw.mjs --app --kind devtools`, style `data-terminal`, seed
  798077632): figures in a monospace, text in a grotesk. The grotesk is the library's `archivo-compressed` system.
- Martian Mono replaced the sheet's mono because its width axis matches Archivo's narrow heads. The owner approved the
  pairing in rounds 1 and 2.
- No font file is committed. `next/font/google` fetches and self-hosts the files at build time.

### Scale (px; nothing under 12, per `readability.test.ts`)
| Step | Size / line height | Face | Class | Used for |
|---|---|---|---|---|
| label | 12 / 16 | Archivo 500, or 75% 500 in the rail | `text-xs` | rail labels, stat labels, field labels, hints, captions, table heads |
| mono value | 12.5 / 16 | Martian 400 | `text-sm font-wm-mono` | slugs, ids, times, counts, state words, chips |
| list label | 13 / 16 | Archivo 400; 500 when active | `text-[13px]` | job titles in the sidebar, buttons, summaries |
| body | 14.5 / 22 | Archivo 400 | `text-body` | sentences, transcript text, progress text, answers |
| input | 16 under `md`, 14.5 from `md` | Archivo, or Martian in the repo field and composer | `text-base md:text-body` | keeps iOS from zooming; `INPUT` keeps `text-base` |
| panel title | 16 / 24 | Archivo 75% 650 | `text-base` | panel h2s, the job page's section h2s, the embedded console h2 |
| page title | 22 / 28 desktop, 18 / 24 phone | Archivo 75% 650, tracking -0.01em | `text-[18px] md:text-[22px]` | every h1 |
| stat figure | 34 / 36 | Archivo 75% 600, tabular | `text-[34px]` | stat tiles (the Last 7 days line is 22 / 28) |

**Mono or Archivo, per element** (everything not listed keeps its current face):

| Element (file) | Today | Becomes |
|---|---|---|
| brand "golem" (shell) | mono 13, 600, tracked | Archivo 75% 700 14, untracked |
| "/ work-mode" (shell) | mono 13 | Martian 12 subtle |
| nav and rail labels, Repos / Jobs, lane words (shell) | sans 12.5 to 13, 600 | Archivo 75% 500 12 |
| repo slug in the list (shell) | mono 13 | Martian 75% 12.5 |
| job title in a sub-row or live row (shell) | sans 13 | Archivo 13 |
| live-row repo, question counts (shell) | mono 12 | Martian 12 |
| phone top bar "work-mode / work" (shell) | mono 13 | Martian 12.5; the lane word in `text-wm-lane` |
| every h1 (dashboard, console, job, repo, new job) | mono 16, 600 | Archivo 75% 650 22. The repo h1 is a slug: **Martian 87.5% 500 18**. |
| panel titles `PANEL_TITLE` (dashboard, usage) | mono 12, caps, tracked | Archivo 75% 650 16, sentence case as written |
| `Section` h2 (job pane) | mono 12, caps, tracked | Archivo 75% 650 16 |
| field labels and the Drive legend (bits, new job) | mono 12, 600, caps, tracked | Archivo 500 12 muted |
| `StatTile` label (ops/stat-tiles) | mono 12, caps, tracked 0.14em | Archivo 500 12 muted (Work Mode variant only, see §5) |
| `BUTTON`, `BUTTON_PRIMARY` (bits) | mono 13 | Archivo 500 13; primary 600 |
| empty and error sentences ("No jobs in this lane yet.", "The hub is unavailable.") | mono 13 | Archivo 13 |
| transcript owner prompt (transcript) | mono 13 | Archivo 14.5 (it is the owner's prose) |
| transcript status, system and event lines | mono 12 to 13 | Martian 12.5 (machine output) |
| progress meta, times, step n/m, chips, flags, state words | mono 12 | Martian 12.5, or 12 inside chips |
| repo filter labels, "Showing n of m jobs" | mono 12 | Archivo 12 muted |
| Live / All segmented control | mono 13 | Archivo 500 13 |
| usage tables (numbers) | mono 12 | Martian 12.5 for numbers; th Archivo 12 muted |
| composer textarea | mono | Martian 87.5% (it is a prompt box, as today) |

## 5. Layout

### 5a. The frame
- **WorkShell root:** `flex h-dvh bg-wm-panel text-wm-text`, plus the data attributes from §1. Drop `text-sm
  leading-relaxed`; set size and line height per element (§4).
- **`<aside>`**, desktop only (`hidden md:flex`): `w-[280px] shrink-0`, with **no** `border-r`. The signal rail at the
  list column's right edge is the sidebar's outer edge, so a border there would draw a double line. It holds the
  rail and the list column. Both the `Lane` nav and the Dashboard and Console links stay **inside this `aside`**, as
  `console-ui.test.tsx` and the e2e test require.
- **The grid layer:** an `aria-hidden`, `pointer-events-none` `div` as the first child of the main column,
  `absolute inset-0 overflow-hidden z-0`. Its child is oversized by 24 px on each side (`inset: -24px`) and carries:
  ```
  background-image: linear-gradient(var(--wm-grid) 1px, transparent 1px),
                    linear-gradient(90deg, var(--wm-grid) 1px, transparent 1px);
  background-size: 24px 24px;
  ```
  The main column gets `relative`; `<main>` and the phone header get `relative z-[1]`. Panels are opaque, so the grid
  shows only in gutters and empty ground. The rail and the list column have no grid.

### 5b. Sidebar, desktop (1440 and every width from `md`)
```
x=0                56 57                                   280
┌──────────────────┬┬────────────────────────────────────────┐
│ ←  Calendar      ││ golem / work-mode                       │ 40  list header (border-b)
├──────────────────┤├────────────────────────────────────────┤│ ← signal rail (1px, 90%)
│ ▌▦ Dashboard     ││ › ◐ acme/api                       2  ─┤ 26  repo row (tap 8px)
│  ▸ Console       ││ › ◆ acme/web                          ─┤
│  + New job       ││ ⌄ ◎ me/dotfiles                       ━┤ active: lane-dim fill, 12×2 tap + glow
│                  ││   │ ◐ Add rate limiting               ─┤ 24  job sub-row, 1px guide
│  ⌂ Repos   (on)  ││   │ ○ Dark mode                       ─┤
│  ≡ Jobs          ││ › ○ …                                 ─┤
│                  ││                (about 33 rows at 900)   │
│        ⋮ flex    ││                                         │
│  ⚙ Settings      ││                                         │
│  ∿ Motion        ││                                         │
│  Personal        ││                                         │ 32
│ ▌Work            ││                                         │ 32  active lane: lane-dim fill + bar
└──────────────────┴┴────────────────────────────────────────┘
```
The glyphs above stand for the lucide icons below. Rail items are 44 px tall except Calendar (40) and the lane words
(32).

**Rail** (`flex w-14 flex-col bg-wm-backdrop border-r border-wm-border overflow-y-auto`, scrollbar hidden). From
the top:

| # | Item | Element and accessible name (unchanged) | Icon (lucide-react 1.72.0, verified) | Box |
|---|---|---|---|---|
| 1 | Calendar | `Link href="/calendar" aria-label="Back to calendar"`; visible text "Calendar" is `aria-hidden` so the name stays exact | `ArrowLeft` | 56 × 40 |
| 2 | Dashboard | `Link`, name "Dashboard", `aria-current` as today | `LayoutDashboard` | 56 × 44 |
| 3 | Console | `Link`, name "Console" | `SquareTerminal` | 56 × 44 |
| 4 | New job | `Link`, name "New job" | `Plus` | 56 × 44 |
| - | 12 px gap | | | |
| 5 | Repos | `button aria-pressed` inside `div role="group" aria-label="Sidebar view"`, name "Repos" | `FolderGit2` | 56 × 44 |
| 6 | Jobs | the same group, name "Jobs" | `ListTree` | 56 × 44 |
| - | `flex-1` spacer | | | |
| 7 | Settings | `Link href="/ops/work-mode/settings?lane=…"`, name "Settings", `aria-current` as the other links | `Settings` | 56 × 44 |
| 8 | Motion (new) | `button type="button" role="switch" aria-checked`, name "Motion" | `WavesHorizontal` (the brief's `Waves` under its 1.72.0 name; `dynamicIconImports` maps `"waves"` to it) | 56 × 44 |
| 9 | Personal | `Link` inside `nav aria-label="Lane"`, `aria-current` as today; word only | none | 56 × 32 |
| 10 | Work | the same | none | 56 × 32 |

**Rail item anatomy.**
- `flex flex-col items-center` with padding-top 8 and padding-bottom 6.
- A 12 px icon (`size-3`, `strokeWidth={1.75}`, `aria-hidden`), a 4 px gap, then the label: Archivo 75% 500, 12/14,
  centred, `whitespace-nowrap`.
- Estimated fit: "Dashboard" is about 45 px against the 48 px inside. Measure it; if it overflows, set that label at
  `font-stretch: 70%`, not a smaller size.

**Rail item states.**

| State | Fill | Icon | Label | Bar |
|---|---|---|---|---|
| Idle | none | `--wm-muted` | `--wm-muted` | none |
| Hover | `--wm-card` | `--wm-text` | `--wm-text` | none |
| Active page (`aria-current="page"`) | `--wm-lane-dim` | `--wm-lane` | `--wm-text` | a `::before` 2 px wide, full height, at `left: 0`, in `--wm-lane` |
| View toggle, pressed (`aria-pressed="true"`, Repos or Jobs) | none | `--wm-lane` | `--wm-text` | none (a view setting is not the page; §2.2 allows one indicator) |
| Motion, on | none | `--wm-lane` | `--wm-text` | none (a switch is not a selection) |
| Motion, off | none | `--wm-subtle` | `--wm-muted` | none |
| Lane word, active | `--wm-lane-dim` | none | `--wm-lane`, weight 600 | the 2 px lane bar |
| Lane word, idle | none | none | `--wm-muted`; hover `--wm-text` on `--wm-card` | none |

Focus on any rail item: the outline sits inset (`outline-offset: -2px`) so the rail does not clip it.

**List column** (`relative flex w-56 min-w-0 flex-col bg-wm-frame`):
- **Header, 40 px** (`border-b border-wm-border px-3`): "golem", Archivo 75% 700 14 `--wm-text`, then `/ work-mode`,
  Martian 12 `--wm-subtle`, 6 px apart. The arrow moves to the rail.
- **The "Repos" caption is removed.** It was `aria-hidden` and repeated the switch.
- **The list:** `nav aria-label="Repos"` or `nav aria-label="Live jobs"` (unchanged), `min-h-0 flex-1 overflow-y-auto
  py-1 pl-2 pr-0`. Rows touch the column's right edge so the taps meet the signal rail. The `ul` keeps `grid`, with a
  1 px gap.

| Row | Height | Anatomy |
|---|---|---|
| Repo row | 26 (`py-[5px]`, line 16) | chevron button 24 × 26, holding a `ChevronRight` 10 px icon (stroke 2) in `--wm-subtle` that rotates 90° when open; the mark (10 px box, 8 px mark); 6 px gap; slug Martian 75% 12.5 `--wm-text`, `truncate`, `title={repo}`; question count Martian 12, 16 high, `px-1` (4 px), `bg-wm-amber-dim text-wm-amber`, 2 px radius, 12 px from the right edge (clear ground for the tap) |
| Job sub-row | 24 (`py-1`, line 16) | `ml-5` (20 px indent) with `border-l border-wm-border` as the guide, `pl-2`; mark; title Archivo 13, idle `--wm-muted`, active `--wm-text`; `?n` Martian 12 amber at the right |
| Live job row | 36 (`py-[3px]`) | mark; title Archivo 13/16, then repo Martian 12/14 `--wm-subtle`; `?n` at the right |
| Error or empty line | auto | Archivo 13 at 8 px padding; amber for the hub error, subtle for empty |

**Row states.**
- **Hover:** fill `--wm-card`, the tap at `--wm-rail` (90%), text `--wm-text`.
- **Active:** fill `--wm-lane-dim` (15.8:1 for the text), the active tap from §1, text `--wm-text`. The active repo's
  container row takes the fill; the link keeps `aria-current`.
- **Repos in view at 1440 × 900:** about 33. The slug column is about 158 px wide (about 134 with a count), which is
  about 26 characters (22 with a count) at Martian 75%. This is estimated; measure it.

### 5c. Phone (below `md`) and the drawer
```
390 × 844, drawer open (Personal lane)
┌──────┬───────────────────────────┬───────┐
│  ←   │ golem / work-mode      [×]│ scrim │ 48 list header; close 32 box, 14 icon
│Calend│                           │ 75%   │
│  ▦   │ ◐ me/dotfiles            ─┤       │ 32 rows
│Dashb │ ○ me/site                ━┤       │
│  ▸   │ …  about 25 rows          ─┤       │
│Consol│                           │       │
│  +   │                           │       │
│ New  │                           │       │
│  ⌂ ≡ │                           │       │  rail items 56 × 52
│  ⚙   │                           │       │
│Settin│                           │       │
│  ∿   │                           │       │
│Person│ (rail foot within thumb   │       │  lane items 56 × 40
│ Work │  reach)                   │       │
└──────┴───────────────────────────┴───────┘
  56            264                  70
```
- **The drawer:** `w-[min(20rem,85vw)]`, the same as today, which is 320 at 390: a 56 px rail and a 264 px list. The
  scrim button becomes `bg-wm-scrim` (no `bg-black`).
- **Close button.** It stays `absolute top-2 right-2`, which now lands in the list header's right end. That header
  gets `h-12 pr-12`, so in the drawer the signal rail and the pulse wrapper start at `top-12` (48), not `top-10`. Box 32 × 32, `X` icon 14 px, `--wm-muted`, hover `--wm-text`.
- **Rail items** are 56 × 52 (icon 12, label 12/14) and the lane words 56 × 40. The fixed items total about 508 px, so
  the rail is `overflow-y-auto` and scrolls on short or landscape screens. The Settings, Motion and lane items sit at the foot.
- **List rows** are 32 for repo rows and sub-rows and 40 for live jobs. The chevron button is 32 × 32 here. About 25
  repo rows fit at 844.
- **The phone top bar** is 48 high, on `--wm-frame`. It has the menu button (32 box, `Menu` 14 px), then
  `work-mode / ` in Martian 12.5 `--wm-muted` and the lane word in `text-wm-lane`. Copy: the separator `·` becomes
  `/` to match the brand row; no test asserts this string.
- The signal rail runs down the list column's right edge in the drawer, as on desktop (it is green in the Personal
  frame).

### 5d. Pages (main pane)
Every page header is 56 px from `md` and 48 px below it, on `--wm-panel`, with `border-b border-wm-border` and
`px-6`/`px-4`. Sticky headers (job, repo) stay sticky.

Panels are `PANEL = "min-w-0 rounded-tile border border-wm-border bg-wm-card"`. A panel title bar is 40 px:
`px-4 border-b border-wm-border`, Archivo 75% 650 16.

**Dashboard**, 1440 (main pane 1160 wide, 24 px gutters, 12 columns):
```
┌ h1: [work] dashboard ─────────────────────────────────────────────┐ 56
│┌ ┐                                                            ┌ ┐│
││ Open jobs   │ Needs you   │ Running     │ Devops             ││ 96   stat strip, 4 × 2, brackets
││ 12          │ 3           │ 2           │ 0                  ││
││ Last 7 days (span 2)      │ PR pass rate│ Build time         ││ 96
│└ ┘                                                            └ ┘│
│ ┌ Needs you (cols 1-7) ──────────────┐ ┌ Repos overview (8-12) ┐ │
│ │ ◆ title / repo chips      [Answer] │ │ ◐ acme/api  4 open … │ │
│ └────────────────────────────────────┘ └───────────────────────┘ │
│ ┌ usage panels: per-PC meters (full width) ───────────────────┐  │
│ ┌ Token use (cols 1-7) ──────────────┐ ┌ Agents (8-12) ────────┐ │
│ ┌ Pull requests (cols 1-12) ──────────────────────────────────┐  │
│ ┌ ❯ work console (embedded, 384 high) ─────── [New conv][Open] ┐ │
└──────────────────────────────────────────────────────────────────┘
```
- **h1:** the lane word in `text-wm-lane`, then "dashboard", Archivo 75% 650 22. The text is unchanged.
- **Stat strip.** It keeps `section aria-label="Lane statistics"`, with `bg-wm-border-strong` and `gap-px` tiles. Each
  cell is 96 px minimum, `bg-wm-card`, `px-4 py-3`. The label is Archivo 500 12 `--wm-muted`, the figure Archivo 75%
  600 34/36 tabular, and the hint Archivo 12 `--wm-muted`. The Last 7 days value is 22/28. The tones are unchanged.
- **Brackets.** One `aria-hidden`, `pointer-events-none` span at `inset: -5px`. It draws four 8 × 8 L-corners, 1 px,
  in `--wm-bracket`, with eight `background-image: linear-gradient(var(--wm-bracket), var(--wm-bracket))` layers,
  sized 8 × 1 and 1 × 8 and positioned at the corners.
- **`StatTile` is shared with `/ops/jobs`** (`src/components/ops/stat-tiles.tsx`). Add an optional
  `variant?: "ops" | "wm"` prop, default `"ops"`, which renders exactly today's classes. The dashboard passes
  `variant="wm"`. No existing prop changes.
- **Needs you and Repos overview:** `grid-cols-12`, with Needs you `lg:col-span-7` and Repos overview `lg:col-span-5`
  (today they are 6 and 6).
  - Rows are `px-4 py-3` with `divide-wm-border`.
  - Titles are Archivo 500 14.5 `--wm-text`. Repos are Martian 12.5 `--wm-muted`.
  - Reason chips are Martian 12, `px-1.5`, 2 px radius, in red or amber dim.
  - Action links are 32 high, Archivo 500 13. Help is `border-wm-red/80 text-wm-red`; the rest are
    `border-wm-border-strong`.
  - Repo rows: line 1 is the mark, the slug and the counts; line 2, indented 18 px to the slug, is one wrapping row
    with 6 px gaps: the amber open-question chip first, then the by-state chips.
  - The by-state chips are `bg-wm-card-2 border-wm-border-strong`, Martian 12.
- **Usage panels:** every panel as above.
  - Layout: the per-PC meters full width, then the same 12-column grid as the row above: Token use `lg:col-span-7`,
    Agents `lg:col-span-5` (edges meet the Needs you / Repos overview split), Pull requests `col-span-12`.
  - Meters: track `bg-wm-card-2` 6 px tall, 2 px radius. The normal fill is `--wm-lane` (blue on Work, green on
    Personal); warning stays amber and limit red, thresholds unchanged. The fill stays `style={{ width }}`
    (data, not animated).
  - The token window buttons are 28 high. The active one is `border-wm-lane text-wm-text bg-wm-lane-dim`.
  - Agents rows: the role name Archivo 100% width 500 13 `--wm-text`; the job link Archivo 100% 400 13
    `text-wm-blue`, underlined (`decoration-wm-blue/50`); device, times and tokens stay Martian 12 subtle.
- **Project usage table:** the cost header names its unit, "Cost (USD)". What is unknown is said in words: `text-xs
  text-wm-muted` under the cost for runs without one, 13 px `text-wm-muted` under the table for deleted runs. No icon or colour.
- **Embedded console:** 384 high, `bg-wm-card`, header 48 with the h2 at 16.
- **Phone:** h1 18; the stats are 2 columns with Last 7 days full width, brackets kept; then everything stacks with
  16 px gaps and gutters.

**Console** (`console/page.tsx`, `ConsolePane` full):
```
┌ h1: ❯ work console   running            [↺ New conversation] ┐ 56
│ transcript (role="log"), px-6 py-4, entries max-w-[960px], gap 14 │
│  ▌❯ owner prompt (Archivo 14.5)                          12:04 │  lane-coloured 2px left bar, bg card
│   ⏺ console text (Archivo 14.5)                                │
│      ⎿ status line (Martian 12.5 subtle)                       │
│  ── system note (Martian 12 subtle) ──                         │
│  ⚑ event (amber dim, border amber/60, Martian 12.5)            │
├ foot: bg frame, border-t ─────────────────────────────────────┤
│ ✻ Working… status (Martian 13 amber)                  [Stop]  │
│┌ ┐ composer (bg backdrop, field border, brackets)        ┌ ┐ │
│└ ┘ [attach] [mic]                               [↑ send] └ ┘ │
└────────────────────────────────────────────────────────────────┘
```
- The `❯` stays as text in `--wm-subtle`. The state word is Martian 12.5 subtle.
- The owner entry's left bar becomes `border-wm-lane`. It was `border-wm-blue`; the bar is the lane's.
- The "Jump to bottom" button keeps `BUTTON`, with its shadow replaced by `bg-wm-card` (nothing at rest has a shadow;
  a floating control may, so `shadow` may stay).
- The busy `✻` gets the breathe class (§6).
- Composer: 2 px radius, `bg-wm-backdrop`, `border-wm-field-border`, the corner brackets (as the stat strip, at
  `inset: -4px`) and focus-within as §2.7. The send button is a 32 square on `bg-wm-text` with an `ArrowUp` 16 icon.
  The tool row (attach, mic, send) sits under the textarea in normal flow, `py-2`, behind a 1 px `--wm-border` rule;
  below `md` the textarea is at least 112 px (four 24 px lines) so the placeholder never runs into the row.
- The foot's status line and composer share the transcript's `max-w-[960px]`, so their right edges meet.

**Job (with chat)** (`job/[id]/page.tsx`, `JobPane`, `JobChatPane`):
- **Sticky header**, 56 minimum, wrapping with `py-2`:
  - the repo link, Martian 12.5 `--wm-muted`;
  - a `/` in subtle;
  - the h1, Archivo 75% 650 22, `text-pretty`;
  - the state chip: 24 high, `border-wm-border`, 2 px radius, the decorative mark and the state in Martian 12;
  - "step n of m" in Martian 12.5 subtle;
  - "Ask the console about this" as `BUTTON`, `ml-auto`.
- **Body:** `max-w-3xl` (768), `px-6 py-6`, sections 24 apart. Section h2s are Archivo 75% 650 16 `--wm-text`, with
  the same copy.
- **Flags, priority and PR row:** the flags are Martian 12 chips in red or amber dim. An open job has a "Priority"
  select (P0 to P3, `INPUT`, its label beside it in Archivo 500 12 muted); a refused change shows above the row in the
  red error box and the old value comes back. Every PR is a `BUTTON`: "PR 41", or "PR api 41" when there are more.
- **Qualifier chat** (`JobChatPane`): a panel 448 high, `bg-wm-card`.
  - The header is 40 with the h2 "❯ Qualifier chat" at 16.
  - The transcript is as on the console.
  - The foot has the status line (Martian 13; amber with the breathe mark while qualifying) and the composer with
    brackets. Read-only: the composer at `opacity-60`, placeholder "Read-only".
- **Plan control** (`DriveField`): the legend is Archivo 500 12 muted. Radios are `accent-wm-lane`. The option name
  is Archivo 600 14.5 and the hint Archivo 13 muted.
- **Questions** (`AnswerBox`): `bg-wm-card border border-wm-amber/60 p-4`. The question is Archivo 14.5. "for steven"
  is Martian 12 subtle. The answer field is `INPUT`, and the submit is `BUTTON_PRIMARY`.
- **Actions:** the decision note field, then the buttons in a row with an 8 px gap. Cancel is
  `border-wm-red/80 text-wm-red`. Only the tinted borders already in use are allowed; any new `/NN` alpha must pass the
  contrast test's tinted-border check.
- **Progress:** an `ol` with `border-l border-wm-border pl-3`, items 6 apart. The meta line is Martian 12.5 subtle and
  the text Archivo 14.5. Links are `text-wm-blue underline`.
- **Answered:** the question in Archivo 14.5 muted; the answer in Martian 13 with the green ✓ (text, as today).
- **Brief and description:** `details` with a 2 px radius and `border-wm-border`. The summary is Archivo 500 13,
  muted, hover text.
- **Phone:** the header wraps, h1 18, body `px-4`, chat 448.

**Kanban** (`kanban/[id]/page.tsx`, `KanbanPane`):
- **Header:** the shared page header with the board's name, "work lane" in Martian subtle, the "AI-managed" mark
  and **Switch board**: only the boards of this lane, without lane headings. The open board is
  `bg-wm-lane-dim text-wm-lane font-semibold`.
- **Project controls** (a project's board only, never a standing board): at the header's right end from a 672 px wide
  pane, else on their own row. The label menu of the Projects view (`LabelPicker`), the link **Project page** in blue,
  and **Close project** (`WmButton` danger). Close asks with `window.confirm`, naming the project and saying what happens
  to its open jobs, then opens the project page, which says "Project closed." in green under its header. A refusal shows
  under the details row with the hub's reason. No Close for a workspace or an archived project, as the project page has
  no Archive for them.
- **Details row:** the goal on one line (`truncate`), the progress bar with its counts in Martian 12 muted, a project's
  ETA line, then the buttons Goal, Fast fixes (n) and PM log, then the link "Lane's PM logs". One opens at a time, under
  the row and above the columns. The
  columns' first heading stays in the upper half of the first screen. Only a plan that waits for approval pushes it
  down: that one shows in full.
- **Columns**, from a 672 px wide pane: Planned, In progress and In review share the width (168 minimum, then they
  wrap). Ideas, Done and Stopped are 80 px buttons with the title, the count and a chevron until the owner opens them.
  A closed one with jobs that wait for the owner has an amber edge and says "1 needs you". On a phone the Column
  select shows one column at a time, with the same words in its options; a line above it says what waits for the owner in
  the other columns ("Waiting for you: 2 in Planned").
- **Card:** the title, what it needs, then the state chip and the age on one line, and the ETA line under them. No
  select and no PR link: those are on the job page. What waits for the owner comes first in its column and has a 2 px `--wm-amber` border, the hand
  icon and the words in Archivo 600 13, so it does not depend on colour. Every other card has a 1 px border.
- **Drag:** P0 to P3 show above the cards of the card's own column, the current one marked "now".

**PM log** (`PmLog` and `PmHealthLine` on a board and its overview card, `kanban/log/page.tsx` for a lane):
- **Health line:** the state chip (Not responding is failed, Working now running, At its daily limit amber, events that
  wait review, Idle and Not recorded yet idle), then the facts, the last run and the runs today in body muted. It wraps.
- **On a board:** the health line, what the PM proposes, the composer, then the list, so Tab reaches the composer before the
  list's links. What the PM keeps in mind is the side column.
- **List:** a panel with a 1 px border and a tile radius; on a board 384 high with its own scroll, on the lane page as
  long as it is. Newest on top, a 1 px line between entries. An entry is a label in Archivo 600, on the lane page the
  board's link, the time in Martian 12 subtle at the right, and the text in body muted. Only a failure is red and only
  what is raised to the owner amber; the label says it in words too.
- **Lane page:** the shared page header with "PM logs", "work lane" and a link to Kanban; each board's name (h2, a link)
  with its health line; then the list. No composer.

**Repo** (`repo/[repo]/page.tsx`, `RepoPane`):
- **Sticky header** 56: the mark, the h1 slug in Martian 87.5% 500 18 (`truncate`), then the meta in Martian 12.5
  subtle (copy unchanged).
- **Filter bar:** `px-6 py-3 border-b`.
  - The Live / All group is 32 high, field-border edge, 2 px radius. The pressed item is
    `bg-wm-lane-dim text-wm-lane font-semibold`, replacing today's white fill (blue on dim over panel 6.04, green
    8.19); idle items are `--wm-text` with hover `--wm-card`.
  - Selects are `INPUT`, 32 high, with an Archivo 12 muted label above.
  - "Showing n of m jobs" is Archivo 12 muted. The phone "Filters (n)" button stays.
- **Job list:** each row is a full-width link, 56 minimum, `px-6 py-3`, `divide-wm-border`, hover `--wm-card`.
  - Line 1: the mark, the title in Archivo 500 14.5, the state in Martian 12 subtle, then flags and questions as
    chips.
  - Line 2: `⎿` and the last progress in Martian 12.5 muted with the time in subtle, `truncate`, `pl-4`.

**New job** (`new/page.tsx`, `NewJobForm`):
- The shared page header (56 from `md`, 48 below, `px-6`/`px-4`, `border-b border-wm-border`, `bg-wm-panel`) holds
  the h1 "+ New job in the work lane", Archivo 75% 650 22. The `+` is text in subtle, with the same copy. The form
  keeps `aria-labelledby` on the h1.
- The form is `max-w-2xl` (672), `px-6 py-6` (24 px below the header), fields 16 apart.
- Labels ("Repo", "Title", "Description") are Archivo 500 12 muted, without CSS uppercase. The visible case therefore
  changes from REPO to Repo, and the label text in the DOM is the same.
- The repo input is `INPUT font-wm-mono`. Title is a single line and Description is 6 rows. Each keeps its mic button
  (32 box, field border). The repo row is the same flex row with a 40 px `aria-hidden` spacer in the mic group's
  place, so all three fields end on one edge.
- Then the Drive field, the error line (Archivo 13 red), and the submit (`BUTTON_PRIMARY`, "Create draft").
- **Brackets:** none here. Brackets mark live numbers and live input (the stat strip and the composers) only.

**Settings** (`settings-pane.tsx`, `/ops/work-mode/settings`), the user's own Work Mode settings, one column of at most 768 px:
- **Header** as every page: "Settings" in `H1`.
- **One `section` per group**, titled in `H2`, 24 px apart. A new setting is a field in its group here, never a second page.
  The first group is **Times**.
- **Time zone** is a combobox with a list popup (the APG pattern). The field is `WmInput`, at most 448 px wide, and opens on
  click or the arrow keys. The popup is `bg-wm-panel border-wm-border-strong` and at most 288 px high, with options 44 px
  tall on a phone and 32 px from `md`. The active option has `bg-wm-card-2` and the blue outline; the saved one is 600 in
  `--wm-lane`. Picking an option saves it.
- **Under the field**, 13/20: the time there now in `--wm-muted`, then "Saved. …" in `--wm-green` (`role="status"`) or the
  reason it was not saved in `--wm-red` (`role="alert"`, and the field turns invalid).

**The ETA line** (`eta.tsx`): Martian 12/16, tabular, in `--wm-muted`; amber only when the work runs late. It wraps, and is
never cut or hidden. It stands on every open job and project: sidebar, Dashboard, Overview, Projects, Board, Kanban cards,
repo, project and job pages. The full form, with what the time is based on, is on the project and job pages only.

**Loading** (`loading.tsx`):
- It renders inside the layout, not inside WorkShell. It shows a frame skeleton so the sidebar does not vanish while a
  page loads:
  - from `md`, an `aria-hidden` 280 px ghost `div` (not an `aside`, so the tests' `aside` lookups stay unambiguous): a 56 px `bg-wm-backdrop` rail and a 224 px `bg-wm-frame` column,
    1 px `--wm-border` edges, and a 1 px `--wm-border-strong` line at the column's right edge, with no items;
  - the pane on `bg-wm-panel` with the grid in neutral `--wm-border` at the same 24 px.
- The status keeps `role="status"` and "Loading…", in Martian 13 `--wm-subtle` at `px-6 py-5`. The `✻` stays
  `aria-hidden` and gets the breathe class in place of `motion-safe:animate-pulse`.
- The skeleton is wrapped in the client `MotionScope` (§6), so the toggle governs it too.

**Shared pieces** (`bits.tsx`):
- `BUTTON` becomes `inline-flex min-h-8 items-center gap-1.5 rounded-tile border border-wm-border-strong px-3
  font-wm-sans text-[13px] font-medium text-wm-text hover:bg-wm-card-2 …`, with focus as today plus the glow.
- `BUTTON_PRIMARY` keeps `bg-wm-text text-wm-backdrop` (18.7:1), with Archivo 600 13 and hover `bg-wm-muted`.
- `INPUT` keeps `text-base`, with `md:text-body`, `rounded-tile` and `bg-wm-backdrop`.
- `DictationField` labels and the `DriveField` legend are as in §4.

## 6. Motion score

Every item here is CSS. **There is no fx JavaScript layer.** No canvas, no WebGL, no `motion` library and no
`requestAnimationFrame`, so the fx role does not run. Only `transform` and `opacity` animate. Nothing animates width,
height, top or left, and nothing uses `transition: all`.

### The toggle mechanism (new `src/components/work-mode/motion-toggle.tsx`)
- **Store.**
  - Key: `localStorage["wm-motion"]`, holding `"on"` or `"off"`.
  - Snapshot: the stored value; with none stored, `matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" :
    "on"`.
  - Subscribe: the `storage` event, the media query's `change` and a same-tab `wm-motion` event.
- **`useWmMotion()`** = `useSyncExternalStore(subscribe, getSnapshot, () => "off")`. The server snapshot is `"off"`, so
  the server render and the hydration render agree and nothing flashes. Continuous effects start just after
  hydration, from rest.
- **`MotionToggle`** is the rail's Motion item. It toggles, writes storage and dispatches `wm-motion`.
- **`MotionScope`** is a tiny client wrapper for `loading.tsx` that renders `data-wm-motion`.
- **The frame:** WorkShell's root renders `data-wm-motion={useWmMotion()}`. That is the element the handoff's test
  reads.
- **Panel entry on panes:** `const motion = useWmMotion(); const [enter] = React.useState(motion === "on");`, then
  `className={enter ? "wm-enter" : ""}` on the pane's top-level panels, with `style={{ "--wm-i": n }}` for n = 0 to 5.
  - During hydration this reads the server snapshot, so panes on the first page load do not animate (no flash).
  - Panes mounted on client navigation, or in a test render with motion on, get the class. With motion off they never
    do. This is exactly what the panes test asks for.

### The off switch (in the Work Mode block)
```css
[data-wm-motion="off"], [data-wm-motion="off"] *, [data-wm-motion="off"] *::before, [data-wm-motion="off"] *::after {
  animation: none !important; transition-duration: 0s !important; transition-delay: 0s !important;
}
```
Every continuous effect is declared only under `[data-wm-motion="on"]`, so a missing attribute also means still. The
existing global `prefers-reduced-motion` block in `@layer base` stays untouched. If an owner with reduced motion
switches Motion on, that block still clamps durations, which is accepted: the OS setting wins, and the a11y block is
never weakened.

### Load and navigation
| What | Construction | Duration, easing |
|---|---|---|
| Panel entry (`.wm-enter`, at most 6 per pane, once per mount) | keyframes from `opacity: 0; transform: translateY(6px)` to none; `animation: wm-enter var(--wm-dur-enter) var(--wm-ease-enter) both; animation-delay: calc(var(--wm-i, 0) * var(--wm-stagger))` | 180 ms, cubic-bezier(0.2, 0.7, 0.2, 1), 40 ms stagger |

The panels per pane are:
- **Dashboard:** stats, Needs you, Repos overview, usage (one wrapper), console (5).
- **Console:** the transcript (1).
- **Job:** the header row items stay still; each top-level section (up to 6).
- **Repo:** the filter bar and the list (2).
- **New job:** the form (1).
- **Loading:** none.

### Live
| What | Construction | Timing |
|---|---|---|
| Rail pulse | under `[data-wm-motion="on"][data-wm-live="true"]`: a wrapper span `absolute top-10 bottom-0 right-0 w-px overflow-hidden`; inside it a full-height child whose bottom 24 px hold the segment (`background-image: linear-gradient(to bottom, transparent, var(--wm-lane), transparent); background-size: 1px 24px; background-position: bottom; background-repeat: no-repeat`). The child animates `transform: translateY(-100%)` (segment just above the top) to `translateY(24px)` (segment just below the bottom), so the segment crosses the whole column in the full travel time with no measuring. | 8 s cycle: travel 0 to 30% (2.4 s) with `--wm-ease-pulse`, then held off-screen to 100%. Infinite. |
| Running mark breathe | `.wm-breathe` on every running `StatusDot` and every `✻`: `opacity` 1 → 0.55 → 1 | 1.8 s, ease-in-out, infinite |
| Grid drift | the oversized grid child: `transform` from `translate3d(0,0,0)` to `translate3d(24px,24px,0)` | 60 s, linear, infinite (seamless, since 24 = the cell) |

### Hover and focus
| What | Construction | Timing |
|---|---|---|
| Row and rail item hover | `transition-property: background-color, color; transition-duration: var(--wm-dur-hover); transition-timing-function: ease-out` | 120 ms |
| Tap brightening on hover | the tap's `background-color` from `--wm-tick` (80%) to `--wm-rail` (90%) | 120 ms ease-out |
| Chevron | `transform: rotate(90deg)`, 120 ms ease-out. Today it uses `motion-reduce:transition-none`; it is now governed by the off switch. | 120 ms |
| Focus | outline and glow appear at once. `transition` never includes `outline` or `box-shadow`. | 0 |

**Replaced classes.** Every `motion-safe:animate-pulse` in Work Mode (console busy, chat qualifying, loading) becomes
`wm-breathe`. `motion-reduce:transition-none` on the chevron goes. Nothing in Work Mode uses `tw-animate-css` after
this.

**Reduced motion.** It defaults the toggle to off, which stops all of the above. The global block also clamps
everything. Content is always visible: no element starts hidden without `.wm-enter`, and `.wm-enter` exists only on
client mounts with motion on.

## 7. Assets required

There are no image files and no generated art. The style frames were for the pick and are never assets, and Figma
generation is not needed for the build. The assets role logs one Tier 0 entry for the code-drawn marks and the
third-party fonts.

| id | File | Size | Tier | Description | Used in |
|---|---|---|---|---|---|
| status-marks | inline JSX in `src/components/work-mode/bits.tsx` (`StatusDot`) | 8 × 8 viewBox in a 10 px box | Tier 0 | seven marks, stroke 1.25, `currentColor`, `fill="none"` unless noted (below) | sidebar, every pane |
| cyber-css | the Work Mode block in `src/app/globals.css` | n/a | Tier 0 | grid, brackets, signal rail, taps, pulse, keyframes, motion gate | frame, stat strip, composers |
| font-archivo | `next/font/google` `Archivo`, axes wdth + wght | variable | third-party | OFL 1.1, fetched and self-hosted at build; no file in the repo | Work Mode layout only |
| font-martian-mono | `next/font/google` `Martian_Mono`, axes wdth + wght | variable | third-party | OFL 1.1, as above | Work Mode layout only |

**Status marks.** These use `viewBox="0 0 8 8"`, `width/height 8`, `strokeWidth 1.25` and `aria-hidden` on the
`svg`. The wrapping `span` keeps `role="img"`, `aria-label`, `title` and the colour class.

| Status | Shape |
|---|---|
| needs you (amber) | diamond `M4 .6 7.4 4 4 7.4 .6 4Z`, filled |
| running (green) | ring `r=3.4`, plus the left half filled `M4 .6A3.4 3.4 0 0 0 4 7.4Z`; carries `wm-breathe` |
| in review (blue) | ring `r=3.4` plus a dot `r=1.4`, filled |
| idle (subtle) | ring `r=3.4` |
| done (subtle) | check `M1.3 4.2 3.2 6.1 6.8 1.9`, round caps |
| failed / dead (red) | cross `M1.6 1.6 6.4 6.4M6.4 1.6 1.6 6.4` |
| cancelled (subtle) | ring `r=3.4` plus a slash `M1.6 6.4 6.4 1.6` |

`status-dot.test.tsx` still passes: cancelled has no "✕" text and no red class. The inline ✓ and ✕ glyphs in
`Last7Days` and the answered list stay as text.

### 7a. World bible (verbatim from the picked brief)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a precision instrument panel, set dense and small: thin single-line rows, small icons, tight spacing. Palette: 85% #05070A
near-black graphite, 10% #0C0F14 deep slate panel, 5% #4F9BFF signal blue (#34D08A signal green in the Personal lane)
for light sources only. Light: a single crisp line of light running vertically along the sidebar's inner edge, deep
falloff into the panels. Camera: orthographic, straight-on, no perspective, horizon not visible. Texture: a barely
visible 24 px square grid on the backdrop, no grain on panels. Physical mood: calm, exact, live.

### 7b. Effects plan (live effects; all CSS, no fx role)

**The cyber detail set** (every element is `aria-hidden`, `pointer-events-none` and causes no layout shift):

| Detail | Where | Job | Static or moving |
|---|---|---|---|
| Signal rail, 1 px at 90% lane with a static 4 px glow | the list column's right edge | which lane | static |
| Taps, 8 × 1 at 80%; active 12 × 2 at 100% with a 4 px glow at 40% | every list row | which row | static, plus a 120 ms hover |
| Rail pulse, a 24 px lane segment | over the signal rail, only while a job runs | an agent is working | moving |
| Rail item bar, 2 px lane | the active rail item and the active lane word | which page or lane | static |
| Grid, 24 px at 6% lane | the main pane ground only | depth | drifting |
| Corner brackets, 8 px L, 1 px, 60% lane | the stat strip; the console and chat composers | live numbers, live input | static |
| Focus glow, a 4 px blur at 25% blue | every focusable element | focus at a glance | static, instant |
| Martian Mono values | machine values only | data reads as data | n/a |

**What the off toggle disables** (`data-wm-motion="off"`):
- the rail pulse;
- the running-mark and `✻` breathe;
- the panel entry;
- the grid drift (the grid stays, still);
- every hover and chevron transition, which become instant.

It disables nothing else. The rail, taps, brackets, grid, glow and every colour stay, and the layout is identical.
With the attribute missing (server render, no script), everything is still.

## 8. Content

No copy changes, except two visual-only ones:
1. The phone top bar's separator `·` becomes `/`.
2. Field and panel labels lose their CSS `uppercase`. The DOM text is unchanged.

New strings, with the existing names unchanged:
- the rail's visible labels: "Calendar" (`aria-hidden`, since the link keeps `aria-label="Back to calendar"`),
  "Dashboard", "Console", "New job", "Repos", "Jobs", "Personal", "Work";
- the Motion switch's name, "Motion".

Data stays whatever the hub returns. Nothing is invented: no charts, no extra statistics.

## 9. Provenance

| Value | Source |
|---|---|
| Every `--wm-*` hex, the dims at 0.13 | given (round 2 A and C briefs, picked) |
| Alpha variants: rail .90, tick .80, grid .06, bracket .60, glow .40, focus glow .25 | given (C brief: rail .70, tick .35); rail raised to .90 in fix pass 1 and tick to .80 in fix pass 2 by the critique; written here as literal tokens (decided) |
| `--wm-scrim` | decided (replaces `bg-black/60`) |
| Contrast figures | measured (test formula, `<work>/scratch/contrast-*.mjs`) |
| Sidebar 280 = 56 + 224; rows 26, 24, 36; rail items 44, 40, 32; icons 12; marks 8 in 10; drawer rail 52 and 40, rows 32 and 40 | given (C brief) |
| "Today" sizes in the brief's table | **inferred** from classes. The brief assumed `text-sm` = 14 px, but this repo sets `--text-sm: 12.5px`, so today's rows render at about 32 to 33 px, not more. The new sizes are absolute and unaffected. |
| Type faces, axes, scale | given (C brief); the per-element table is decided |
| Panel `bg-wm-card` (today `bg-wm-frame`), the 2 px radius everywhere | decided (A brief's surface roles; the existing `--radius-tile`) |
| `WavesHorizontal` icon for Motion | given (the brief's `Waves`, renamed in lucide-react 1.72.0; verified in `dynamicIconImports.mjs`) |
| The other icons | verified in `node_modules/lucide-react/dist/lucide-react.d.ts` |
| Motion timings and easings | given (A and C briefs) |
| The toggle mechanism, the server snapshot "off", the entry only on client mounts | decided |
| Frame details not taken (unlabelled icons, four stats, charts, top tabs) | measured from the frames; overridden by the brief |

## 10. Drift guards

1. **The lane stops being the accent.** Each new blue button, link colour or active state is a reasonable choice on
   its own, but together they turn the lane signal back into a generic blue theme.
   *Rule:* `--wm-lane*` is the only accent for selection, rail and brackets. `--wm-blue` stays for review, links and
   focus only. In the Personal lane frame, no selection, active fill or bracket may be blue. The critic checks this on
   the Personal shots.
2. **Template chrome creeps back in:** mono for everything, tracked-caps labels, rounded cards with shadows, icon
   tiles on rows.
   *Rule:* the §4 per-element table is binding, with no `uppercase` or `tracking-*` in Work Mode and Martian only for
   machine values. Rows carry no icon (only the status mark). Panels are flat at a 2 px radius with no resting shadow.
3. **Breaking the tests or leaking out of Work Mode.** Colour literals after `.wm-scroll,`, a token outside the first
   `:root`, or fonts in the root layout.
   *Rule:*
   - New colours go only in the first `:root`.
   - New Work Mode CSS goes only between `.ops-dark` and `.wm-scroll,`.
   - `next/font` is loaded only in the Work Mode layout.
   - `StatTile` changes only behind `variant="wm"`.
   - Shoot `/calendar` and `/ops/jobs` before and after: the calendar is identical; the ops pages differ only by the
     darker `--wm-*` values.

## 11. Definition of done

**The builder:**
- `npm run lint && npm run typecheck && npm test && npm run e2e` pass, including:
  - the new `theme.test.ts`, `motion-toggle-ui.test.tsx`, `sidebar-redesign-ui.test.tsx` and
    `panes-redesign-ui.test.tsx`;
  - the §3e pairs added to `contrast.test.ts`;
  - `scrollbar.test.ts` and `readability.test.ts` unchanged and green.
- Existing tests are edited only where they assert a replaced class.
- Accessible names are exact: "Back to calendar", "Dashboard", "Console", "New job", "Repos", "Jobs", "Personal",
  "Work", "Open sidebar", "Close sidebar". `aside` contains both the `Lane` nav and the Dashboard and Console links.
  Only one `aside` is visible at any width.
- Shots go to `docs/screenshots/work-mode-redesign/`, before and after, desktop and phone, at the kit's sizes, with
  `shoot.mjs` on the dev server URL. Pages: the dashboard (Work lane), the console, a PLAN job with chat, a repo, new
  job, and the drawer open in the Personal lane. Add one shot with Motion off.
- The Builder measures and records in `BUILD-NOTES.md`:
  - "Dashboard" fits its rail label;
  - slug characters in view at 224 and 264;
  - repo rows in view at 1440 × 900 (target about 33) and at 390 × 844 (about 25);
  - the tap meeting the signal rail in Chromium with classic scrollbars.
- No console errors; no horizontal overflow at 1440 or 390.

**The critic:**
- Each screen has one focal point. The lane colour visibly changes the rail, taps, brackets, grid and active fills
  between the Work and Personal shots, and nothing else changes.
- Nothing in Work Mode is under 12 px.
- The Motion-off shot is identical to the on shot, apart from motion.
