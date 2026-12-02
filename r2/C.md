# Direction C (round 2): Lane signal, split rail

**Note for the owner:** Lane signal is set at A's darkness and contrast, but the sidebar is compacted another way. The links and switches move into a slim 56 px column of small icons with their labels underneath, which leaves the whole second column for your repos (about 33 in view).

## What changed from round 1, in answer to the feedback
C takes A's answer to "darker" and "more contrast" exactly: the same palette, the same contrast and the same rail at 70%.

The difference is how the sidebar gets smaller. A and B shrink every row of one column. C splits the sidebar into two columns, 280 px in all against 288 today:
- **An icon rail, 56 px.** It holds everything that is not a repo or job. Each control is a small icon over a 12 px label.
- **A list column, 224 px.** It holds only the brand row and the list.

The controls stop competing with the list for height, so the list gets almost the full height of the screen. The symbols are smaller than today: 12 px icons and 8 px status marks. The rows in the list are A's rows.

The idea, the type pairing, the signature, the dashboard and the motion set are unchanged.

## Idea (from the subject)
Work Mode has two lanes, Personal and Work, and the lane becomes the circuit the screen runs on. The accent is the colour of the lane you are in. The repos and live jobs hang off one vertical signal line like taps on a bus. The lane switch sits at the foot of the icon rail, where it reads like the console's power selector.

## World bible (for style-frame prompts, verbatim)
Art direction for "Work Mode": a high-fidelity dark product interface rendered flat and front-on, like a crisp
screen capture of a precision instrument panel, set dense and small: thin single-line rows, small icons, tight spacing. Palette: 85% #05070A
near-black graphite, 10% #0C0F14 deep slate panel, 5% #4F9BFF signal blue (#34D08A signal green in the Personal lane)
for light sources only. Light: a single crisp line of light running vertically along the sidebar's inner edge, deep
falloff into the panels. Camera: orthographic, straight-on, no perspective, horizon not visible. Texture: a barely
visible 24 px square grid on the backdrop, no grain on panels. Physical mood: calm, exact, live.

## Palette (`--wm-*`, every pair checked)
C uses the same tokens as Direction A: backdrop #020304, frame #05070A, panel #080A0E, card #0C0F14, card-2 #12161D, border #202833, border-strong #2F3A47, field border #6E7A8A, text #F1F4F8, muted #B6BFCB, subtle #9AA5B3, blue #4F9BFF, green #34D08A, amber #F3B53F, red #FF7366, dims at `/ 0.13`, dot-off #1A2029. It adds `--wm-lane`, `--wm-lane-dim`, `--wm-rail` (the lane tone at `/ 0.70`) and `--wm-grid` (`/ 0.06`).

The icon rail sits on `--wm-backdrop` and the list column on `--wm-frame`. A 1 px `--wm-border` separates them.

**Contrast.** The 72 pairs in `pairs-A.txt` all pass, with the lowest text pair at 5.33:1. C uses two pairs that A does not, and both are covered:
- Text and muted on the backdrop, for the rail labels: 18.7:1 and 11.1:1.
- The lane tone on its dim tint over the backdrop, for the active rail icon. This is 6.4:1 in blue and 8.8:1 in green.

## Type
C uses Archivo and Martian Mono, the same as round 1.
- **Rail labels.** Archivo at `font-stretch: 75%`, weight 500, 12 px, line-height 14. They are in sentence case and untracked.
- **Slugs in the list column.** Martian Mono at **wdth 75** and 12.5 px, so the full `owner/repo` fits the 224 px column.
- **Scale (px).** 12 rail label and label, 12.5 mono value, 13 list label, 14.5 body, 16 panel title, 22 page title, 34 stat figure. Nothing is under 12.

## Layout

### Sidebar sizes: today against this direction (desktop)
Today's values are computed from the classes, not measured. The shell sets `text-sm leading-relaxed` (14 px / 1.625).

| Element | Today (classes → rendered) | Direction C |
|---|---|---|
| Sidebar width | `w-72` → 288, one column | **280**: a **56** icon rail and a **224** list column |
| Back-to-calendar | 24 box with a 14 icon, in the brand row | the rail's top item, **56×40**: a 12 icon over "Calendar" at 12 px. It keeps `aria-label="Back to calendar"`. |
| Brand row | 48, full width | the list column's header, **40**: "golem" Archivo 75% 700 14 px, `/ work-mode` Martian 12 px |
| Nav (Dashboard, Console, New job) | rows of about 35, a 14 icon beside 14 px text | rail items of **56×44**: padding-top 8, a **12** icon (stroke 1.75), a 4 px gap, then the label at 12/14, padding-bottom 6 |
| Repos / Jobs switch | segmented, 32 in a 40 well | two rail items of **56×44**, under a 12 px gap. The icons are lucide `FolderGit2` and `ListTree`. It stays `role="group" aria-label="Sidebar view"` with `aria-pressed`. |
| "Repos" caption | 12 px mono caps, about 28 | **removed** |
| Repo row | about 33, a chevron in a 32×32 button | **26**: py 5, line-height 16. The chevron is a **10** icon in a **24×26** button. |
| Status mark | a 12 px text glyph in a 14 box | an **8 px** drawn mark in a **10 px** box, with a 6 px gap |
| Repo slug | 13 px system mono | Martian Mono **12.5 px** at wdth 75 |
| Question count | 12 px mono, amber-dim fill | 12 px mono, **16 high, px 4**, amber-dim fill |
| Job sub-row | about 33 | **24**: py 4, Archivo 13 px, a 20 indent with a 1 px guide |
| Live job row | about 49 | **36**: title 13/16, repo 12/14 |
| Motion toggle (new) | none | rail foot item, **56×44**. The icon is lucide `Waves`, at 12, in the lane colour when on and in subtle when off. The label is "Motion", and the item is a switch with `aria-checked`. |
| Lane switch | caption and 40 high buttons, foot about 97 | the rail's last two items, **56×32** each. They show the word only, "Personal" or "Work", at 12 px. The active item gets the lane-dim fill and a 2 px lane bar on its left edge. It stays `nav aria-label="Lane"` with the same links. |
| Repo rows in view at 900 px | about 16 | **about 33** (the list column has only its 40 px header above it) |

**Active rail item.** It takes the `--wm-lane-dim` fill and a 2 px `--wm-lane` bar on the rail's left edge. Its icon is in the lane colour and its label in `--wm-text`. Idle items are in `--wm-muted`.

**Rail order, top to bottom:**
1. Calendar.
2. Dashboard, Console and New job.
3. A 12 px gap.
4. Repos and Jobs.
5. A flexible space.
6. Motion.
7. Personal and Work.

**Fit.**
- "Dashboard" at 12 px in Archivo at 75% is estimated at about 45 px. That fits the 48 px inside the 56 px item; measure it in the build.
- The slug column is about 158 px, or about 134 px with a count. At an assumed advance of 0.47 em, that is about 26 characters, or 22 with a count. Today it is about 27.
- Slugs keep the full text, truncate at the end, and have a `title`.

**Status marks.** These are the same as in A: seven SVG shapes at 8 px wherever `StatusDot` appears, `role="img"`, with labels and colour classes kept.

**The signal rail.**
- A 1 px line at the sidebar's outer right edge, in `--wm-rail` (70%).
- A **6 px** tick from it into every list row, at 35%.
- The active row's tick is 2×10 at 100% with a 4 px glow at 40%.

The icon rail itself carries no line. It marks the active item with its left bar, so each column has one indicator.

### Phone drawer
- **Width.** `min(20rem, 85vw)`, 320 at 390, the same as today: a **56** rail and a **264** list.
- **Rail items.** **56×52** (a 12 icon, label at 12/14) for thumbs. The lane items are 56×40.
- **List rows.** 32 for repos and sub-rows, 40 for live jobs.
- **Rows in view.** About 25 at 844.
- **Close button.** It sits in the list header, top right: a 32 box with a 14 icon.
- **Rail foot.** The Motion item and the lane items sit at the bottom of the rail, within thumb reach.
- **Top bar.** 48, unchanged from A.

### Dashboard
The dashboard is round 1's layout, unchanged, on A's tokens. The main pane is 8 px wider than today, because the sidebar is 280 px.

## Cyber detail set (CSS only, `aria-hidden`, `pointer-events: none`)
| Detail | Where | Job |
|---|---|---|
| The signal rail and taps | the outer right edge of the list column | which lane, which row |
| The rail item's 2 px lane bar | the active item in the icon rail | which page, in the lane colour |
| A 24 px grid at 6% of the lane tone | backdrop and panel ground only (not under the icon rail's items) | depth |
| Corner brackets (8 px L, 1 px, lane tone at 60%) | stat strip and composer | live numbers and input |
| Focus | a 2 px blue outline plus a 4 px glow at 25% | focus at a glance |
| Mono labels | machine values only | lowercase, untracked |

## Motion set (all under the toggle)
The motion set is the same as A's:
- **Rail pulse:** 24 px, 2.4 s, every 8 s while a job runs.
- **Running mark:** a 1.8 s breathe.
- **Panel entry:** 180 ms, with a 40 ms stagger.
- **Grid drift:** over 60 s.
- **Hover:** 120 ms.

The Motion rail item flips `data-wm-motion`. It is stored in localStorage and defaults to off under reduced motion.

## Signature move
One `--wm-lane` variable on the frame recolours the rail, the taps, the active rail bar, the selection lines, the brackets and the grid. Switching lanes from the rail's foot visibly re-wires the console, and a single pulse running down the rail says an agent is working.

## Waivers and profile
These are as in round 1.

## Style frames wanted
- **The dashboard** at 1440 x 900, in the Work lane.
- **The phone drawer** at 390 x 844, in the Personal lane.

**For the image model:**
- **Contrast and darkness.** The ground is visibly darker than round 1's frame A. Primary text marks are near white and secondary marks are light grey. Panel edges are clearly visible 1 px lines.
- The sidebar is **two columns**:
  - A **4% wide** near-black strip of small line icons, each with a tiny label under it. There are six at the top and three at the foot. The last two at the foot are words only, and one of them is tinted.
  - Beside it, a **15.5% wide** column of thin single-line repo rows. They run almost the full height, with only a short header above them.
- The phone drawer is 82% of the width: the same strip, beside about 25 rows.
- **Must be absent:**
  - Any icon on a repo or job row.
  - Large icon tiles.
  - Avatars.
  - Card-shaped rows.
  - Rows taller than about twice their text.
