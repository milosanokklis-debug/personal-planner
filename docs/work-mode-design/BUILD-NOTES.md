# Work Mode redesign: build notes (round 2 C, "Lane signal, split rail")

## What was built
- `src/app/globals.css`: the `--wm-*` values from §3a in the first `:root` (new alpha, scrim and motion tokens as
  literals); the `@theme inline` lane, scrim and font entries (§3c); one Work Mode block between `.ops-dark` and
  `.wm-scroll,` with the motion gate, lane aliases, rail items, taps, pulse, grid, brackets, breathe, entry keyframes
  and the focus glow. Colours only through `var(--wm-*)`. The global `prefers-reduced-motion` block is untouched.
- `src/app/(work-mode)/ops/work-mode/layout.tsx`: Archivo and Martian Mono via `next/font/google` (wdth axis), applied
  as variables with `wm-root font-wm-sans`. The root layout is unchanged.
- `src/components/work-mode/motion-toggle.tsx` (new): `useWmMotion` (useSyncExternalStore; server snapshot "off";
  no `matchMedia` means "on"), `useEnter`, `MotionToggle` (`role="switch"`, name "Motion"), `MotionScope`.
- `shell.tsx`: the frame attributes, the 56 px icon rail + 224 px list column (264 in the drawer), signal rail, pulse,
  taps, grid layer, the scrim token, the phone top bar. Every name, role, href and test id kept.
- `bits.tsx`: the seven drawn SVG status marks; `BUTTON`, `BUTTON_PRIMARY`, `INPUT`, labels and the Drive field per §4.
- Every pane (dashboard, console, transcript/composer, job, job chat, repo, new job, usage panels), `loading.tsx`
  (frame skeleton in a `MotionScope`), and the two page error lines restyled per §4/§5d. `wm-enter` on top-level
  panels when the pane mounts with motion on.
- `src/components/ops/stat-tiles.tsx`: optional `variant?: "ops" | "wm"`; the default renders today's classes.
- Manifest: `status-marks` and `cyber-css` set to `picked` with `used_in`.

## Deviations from the spec
1. **Word spacing.** Archivo's space glyph is narrow and closes up at 75% width ("Openjobs", "Newjob" in the first
   shots). Added `word-spacing: 0.06em` on `.wm-root`, `0.12em` on `.font-stretch-75%` and `normal` on Martian.
2. **Rail item padding** is `px-0.5` (51 px inside), and the Dashboard label is at `font-stretch: 70%` as §5b asks:
   at 75% it measured 49 px against 47 px inside with `px-1`.
3. **List scrollbar on the left.** With classic scrollbars (Chromium with `--hide-scrollbars` removed) the 10 px
   scrollbar sat between the taps and the signal rail (tap right edge 270, rail at 279). The list `nav` is
   `direction: rtl` with its children `ltr`, so the scrollbar moves to the column's left edge and the taps meet the
   rail (tap right 280, rail 279-280).
4. **Focus glow** is one rule (`.wm-root :focus-visible { box-shadow }`) plus `.wm-composer:focus-within`; the 2 px
   blue outline stays in each control's classes. The composer textarea opts out (`data-wm-bare`) since its form shows
   the ring.
5. **Running marks breathe** via `wm-breathe` on the `StatusDot` span, so a running dot pulses wherever it appears.
6. The read-only composer is `opacity-60` on the form (as §5d); the embedded console does not animate its own
   transcript (it enters with the dashboard's console wrapper, panel 5).
7. **Shots location.** §11 names `docs/screenshots/work-mode-redesign/`; the handoff limits shots to
   `docs/work-mode-design/shots/` (git-excluded), so the self-check shots are in `shots/self/`.

## §11 measurements (Chromium via Playwright, dev server, mock hub)
| What | Result |
|---|---|
| "Dashboard" rail label | 48 px at 70% in a 51 px content box (56 px item, `px-0.5`, 1 px border): fits |
| Martian 75% at 12.5 px | 8.0 px per character |
| Slug characters in view, 224 px column | 18 with a question count, about 20 without (spec estimate 26/22: Martian is wider than estimated) |
| Slug characters in view, 264 px drawer | 22 with a count |
| Repo rows in view, 1440 × 900 | 31.6 (26 px row + 1 px gap; target about 33) |
| Repo rows in view, 390 × 844 drawer | 23.9 (32 px row + 1 px gap; target about 25) |
| Tap meets the signal rail, classic scrollbars | yes after deviation 3 (row right 280, rail 279 to 280) |
| Rail item heights | Calendar 40, items 44, lane words 32 (desktop); 52 and 40 in the drawer |
| `@font-face` width axis | `font-stretch: 62% 125%` (Archivo) and `75% 112.5%` (Martian) are generated, so `font-stretch` works without `font-variation-settings` |
| `/calendar` before and after | byte-identical PNGs at 1440 and 390 |
| `/ops/jobs` | differs only by the darker `--wm-*` values (no fonts, no effects) |
| shoot.mjs, every Work Mode page at 1440 and 390 | 0 console errors, 0 exceptions, 0 external requests, no overflow, no unloaded fonts |

## Existing tests edited
None. Every existing test passes unchanged; the red tests from 93bb35b pass unedited.

## Checks
- `npm run lint`: 0 errors (108 pre-existing warnings in tests outside Work Mode).
- `npm run typecheck`: pass.
- `npm test`: 2958 of 2959 pass; the one failure is `AC-8.5` in the lab suite, a 5 s timeout under full-suite load
  that passes when run alone (unrelated to this change). `npm run e2e` left to the Builder.

## Next
- Measure rows and slugs against a real hub with many repos; consider 70% width for list slugs if 18 characters is
  too few.
- Check the rail pulse on a lane with a running repo (the mock has none in a running repo status at the moment of
  the shots; covered by the jsdom `data-wm-live` test).
