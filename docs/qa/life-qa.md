# Life side QA (/, /life, /life/calendar, /life/tasks)

Spec: `tests/e2e/life-qa.spec.ts` (6 screens x 1440, 390, 320 = 18 cases). Each checks: no console error/pageerror, no horizontal overflow, one h1, `lang` set, axe (wcag2a/aa, 2.1 aa, 2.2 aa) no serious/critical violations. Screenshots: `docs/screenshots/life-qa/<screen>-{desktop,phone}.png` (12 files, full page).

| Screen | Console | A11y (axe) | Overflow (1440/390/320) | Fix |
|---|---|---|---|---|
| `/` | clean | pass | none | - |
| `/life` | clean | pass | none | - |
| `/life/calendar` day / week / month | clean | before: `aria-valid-attr-value` (view tabs pointed `aria-controls` at a panel that does not exist); after: pass | none | `aria-controls={undefined}` on the view tabs in `src/components/life/calendar-view.tsx` |
| `/life/tasks` | clean | pass | none | - |

Failed before the fix: 9 calendar cases (day/week/month x 3 widths). All 18 pass after.

## Keyboard focus on view and date changes (job 1a53bacf)

`/life/calendar` dropped focus to the page body after every view or date change, so arrow keys worked once. Fixed: `CalendarView` stays mounted and follows its props. Covered at 1440 and 390 by `tests/e2e/life-calendar.spec.ts` (failed before the fix); shots `docs/screenshots/life-qa/calendar-focus-{desktop,phone}.png`.

## Known gaps left (not fixed, out of scope)
- Event detail on chip click, the session look, the todos index.
- Year 9999 month view errors (not a trivial clamp; untouched).
- Axe does not check every hover/focus state's contrast; no manual screen-reader pass.

## Suites
- `npm run typecheck`: pass. `npm run lint`: 0 errors (112 pre-existing warnings). `node scripts/check-isolation.mjs`: pass.
- `npm test`: 3568 pass, 3 fail: `tests/planner/agent-cli-isolation.test.ts` AC-1.4 (x3). The sandbox home has `/home/agent/.claude`, which the test forbids in a parent of the temp dir. Environment, not this change.
- `npm run e2e`: 81 pass, 2 fail: `work-mode-projects.spec.ts:51` and `work-mode-usage.spec.ts:38`. Both also fail on an unmodified tree in this sandbox (work-side files, not touched). So not all suites are green here; CI must confirm.
- New dev dependency: `@axe-core/playwright`.
