# Direction B: Kiln

**Note for the owner:** a warm near-black console in bone-white type where only running jobs glow, ember like a lit kiln.

## Idea (from the subject)
The product is called golem: a figure of clay that works once it is fired up and given its word. Here the console is
the kiln room. The ground is fired-clay umber-black and the chrome is bone with no hue. The one warm light is the
running state: a job that is building glows ember through a small "peephole" behind its status glyph. The
headings and stat figures are set in a chamfered, stamped techno face, like marks pressed into a fired plate.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of an instrument plate in a dim kiln room. Palette: 85% #0A0807 fired-clay umber-black, 10% #13100E
warm stone panel, 5% #F2894A ember orange for light sources only. Light: small ember glows from inside a few status
marks, warm and low, deep falloff, nothing else lit. Camera: orthographic, straight-on, no perspective, horizon not
visible. Texture: faint horizontal scan lines on the stat plate only, matte stone elsewhere. Physical mood: warm,
heavy, deliberate.

## Palette (`--wm-*`, every pair checked)
| Token | Hex | Role |
|---|---|---|
| `--wm-backdrop` | #050403 | composer and input wells |
| `--wm-frame` | #0A0807 | sidebar, top bars |
| `--wm-panel` | #0E0B0A | main pane ground |
| `--wm-card` | #13100E | panels, the stat plate |
| `--wm-card-2` | #1A1613 | hover, selected row |
| `--wm-border` | #241E1A | panel edges, rules |
| `--wm-border-strong` | #332B25 | plate dividers, scrollbar |
| `--wm-field-border` | #7A6D61 | inputs, mic button |
| `--wm-text` | #F2EBE3 | bone: body, headings, primary button fill, selection mark |
| `--wm-muted` | #BBAFA2 | secondary text |
| `--wm-subtle` | #A29689 | hints, placeholders, times |
| new `--wm-ember` | #F2894A | running state only, and the peephole glow |
| new `--wm-ember-dim` | `rgb(242 137 74 / 0.13)` | running chip tint |
| `--wm-green` | #6FD08F | Personal lane |
| `--wm-blue` | #8FB4FF | Work lane, review state, links, focus ring |
| `--wm-amber` | #EBCB4A | needs you (sulphur yellow, moved away from ember) |
| `--wm-red` | #FF6B86 | failed, HELPMEE, cancel (crimson, moved away from ember) |
| `--wm-*-dim` | the tone at `/ 0.13` | status tints |
| new `--wm-scan` | `rgb(242 235 227 / 0.035)` | scan lines on the plate |

Every surface is darker than today's token of the same name (relative luminance 0.63x to 0.82x of today's value), as the handoff asks.
Contrast (repo test formula, 96 pairs, all pass): text 16.0:1 on card; subtle 6.2:1 on card-2 (lowest text pair);
ember on its tint over card, card-2 and panel 5.9:1 to 6.6:1; every tone on its dim tint over card, card-2, panel and
frame at 4.5:1 or more; frame text on bone 16.9:1, on blue 9.7:1 and on ember at 4.5:1 or more; field border 3.8:1 or more on
backdrop, panel, frame and card; tinted borders and Northlane pairs pass. Text stays 4.5:1 over the brightest
scan-line pixel. Hues are spaced to keep "running" apart from "needs you" and "failed": ember 23°, sulphur 48° (25° away,
but much lighter), crimson 349°. Every state also keeps its glyph (◐ ◆ ✕), so colour is never the only cue. Tokens are plain hex or `rgb(/ a)` in the
first `:root` block, the only form `contrast.test.ts` parses.

Code note: running moves from `wm-green` to the new `wm-ember`. The `STATUS` map in `bits.tsx` and the running chips
and stat tones point at ember. Green stays for the Personal lane. This is a visual change only.

## Type
- **Headings and stat figures: Tektur** (variable, `wght` 400-900, `wdth` 75-100; `next/font/google` name `Tektur`,
  `axes: ["wdth"]`). Page title 26 px at weight 600, `wdth` 85. Panel titles 15 px at 600. Plate figures 40 px at 500,
  tabular. Sentence case, tracking -0.01em.
- **Text: Hanken Grotesk** (variable 100-900, `Hanken_Grotesk`): body 14.5 px / 1.5 at 400, buttons and emphasis 500.
- **Machine values: Azeret Mono** (variable 100-900, `Azeret_Mono`), 12.5-13 px at 400: repo slugs, ids, times, token
  counts. Lowercase, untracked. This is the third family's one role.
- Provenance (selected from the engines' lists; kit-design has no pairing tool): the taste library's `hanken-medium` system (a grotesk text voice, no bold) for the text, with the display
  taken from the condensed and heavy class of the Hallmark font list (Tektur, unused by the catalog). Tektur's chamfered
  corners carry the stamped-plate idea; the mono comes from the same list's figures-and-measurements set. All three
  are OFL (google/fonts `ofl/tektur`, `ofl/hankengrotesk`, `ofl/azeretmono`) and present in next 16.4.6
  `font-data.json`. Scoped to the Work Mode layout.

## Layout
**Sidebar, desktop (272 px, `--wm-frame`).**
- Brand row (52 px): back arrow, `golem` in Tektur 600 18 px lower case, `work-mode` in mono subtle below it at 11.5 px.
- Nav rows (34 px): the active row has `--wm-card-2` fill, a 3 px bone notch on its left edge and bone text.
- Sidebar view: Repos / Jobs as two flat bone-outlined buttons. Active: `--wm-card-2` fill and bone text; there is no
  hue in the chrome.
- Repos tree as today. Running repos show their ember peephole.
- Foot: the lane switch (Personal / Work in their lane tones), then the motion switch row: the label "Motion"
  with the mono state word "on" or "off" beside it.

**Phone drawer.** The same column at `min(20rem, 85vw)`, foot pinned, motion row above the lane switch. The top bar
(48 px) shows the menu, then `golem / work` in Tektur 15 px.

**Dashboard, desktop.** A 12-column grid, 24 px gutters. The weight sits at the top, the order changes from today, and
the screen's question is "what needs me".
1. Header row (64 px): the h1 "work dashboard" in Tektur 26 px, the lane word in its lane tone.
2. **The stat plate** (full width, `--wm-card`, a 10 px chamfer on the top-right corner, scan lines inside). One row
   of 8 cell widths: Open jobs, Needs you, Running, Devops, Last 7 days (2 cells, its string needs them), PR pass
   rate, Build time. Figures are Tektur 40 px
   and labels Hanken 13 px muted under them. The Running figure has its ember peephole.
3. Needs you, full width: rows on a 48 px pitch, the action button at the right.
4. Two columns: Repos overview (6 columns) and the usage group (6 columns: per-PC meters, Token use, Agents, Pull
   requests stacked).

**Dashboard, phone.** The plate becomes 2 columns, with Last 7 days full width and the chamfer kept. Then Needs you,
Repos overview and the usage panels, with 16 px gutters.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| Ember peephole: a 14 px radial behind the running glyph, ember at 35% | running glyphs only | the one light source: shows what is live |
| Scan lines: 1 px every 3 px at 3.5% bone | the stat plate and the sidebar brand row only | marks the instrument plate; never under body text in lists |
| Chamfered corner (10 px), drawn as a `::before` corner wedge in the ground colour plus a 1 px diagonal edge, never `clip-path` on the element (that would clip its focus outline) | stat plate, composer, primary button | the stamped-plate form; one per container level |
| Bone notch | active nav and active sidebar row | selection without hue |
| Mono for machine values | slugs, ids, times | lowercase, untracked |

## Motion set (all under the toggle; `[data-wm-motion="off"]` removes every one)
- Kiln breathe: the peephole's opacity goes 0.35 to 0.75, 3.2 s, ease-in-out, infinite, on running glyphs only.
- Stamp on change: when a plate figure updates from the poll, it goes from scale 0.97 and opacity 0.6 to 1, 160 ms,
  `cubic-bezier(.2,.8,.2,1)`. It does not run on first paint.
- Panel entry: opacity 0 to 1 with `translateX(-4px)` to 0, 200 ms, 50 ms stagger, at most 5 panels, once per
  navigation.
- Scan drift: the scan-line layer (an oversized pseudo-element) moves `translateY(3px)` over 6 s, linear, on the
  plate only. Transform only.
- Hover: the bone notch grows (`scaleY` 0.4 to 1, 140 ms); row fill 120 ms. Focus is a 2 px `--wm-blue` ring, instant.
- The toggle defaults off under reduced motion and persists in localStorage. When off, the peephole stays lit as a
  still glow, so the running state still reads.

## Signature move
Only running work gives off light: an ember peephole that breathes behind each running glyph (sidebar, Needs you,
the Running figure on the stat plate), on an otherwise unlit, hue-free warm console.

## Waivers and profile
- The handoff asks for mono labels, a scanline texture and a glow, so those bans are waived on the record. Each one
  has the single job listed above. The glow is ember-only and sits behind a glyph, never behind text being read.
- `dark-cyber` applies in its app form, with no hero plate: L1 the umber base, L2 the scan lines, L3 the peephole
  (each glow has its source, the glyph), L5 the plate figures, L7 hover and the stamp.

## Style frames wanted
The dashboard at 1440 x 900 in the Work lane with two running jobs (two peepholes lit) and one needs-you job, and the
phone drawer open at 390 x 844.
