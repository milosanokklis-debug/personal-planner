FAIL

## src/components/work-mode/usage-panels.tsx
- src/components/work-mode/usage-panels.tsx:128 - meter with an unknown percent had no aria-valuenow (axe aria-required-attr, hub-admin) | check: wcag-4-1-2-name-role-value | stage: qa | fixed
- src/components/work-mode/usage-panels.tsx:217 - horizontally scrolling table not keyboard reachable | check: wcag-2-1-1-keyboard | stage: qa | fixed

## src/components/work-mode/hub-admin-panels.tsx
- src/components/work-mode/hub-admin-panels.tsx:88 - scrollable region not focusable (axe scrollable-region-focusable at 320) | check: wcag-2-1-1-keyboard | stage: qa | fixed

## src/components/work-mode/hub-admin-auditors.tsx
- src/components/work-mode/hub-admin-auditors.tsx:274 - fix-job and PR links under 24 px with neighbours (axe target-size at 320) | check: wcag-2-5-8-target-size-minimum | stage: qa | fixed

## src/components/life/calendar-view.tsx
- src/components/life/calendar-view.tsx:56 - keyboard focus dropped to body after a view or date change (the page key remounted the view), so a second ArrowRight did nothing; checked by tests/e2e/life-calendar.spec.ts "keeps keyboard focus across view and date changes" | check: wcag-2-4-3-focus-order | stage: qa | fixed

## src/components/work-mode/transcript.tsx
- src/components/work-mode/transcript.tsx:46 - long chat log not reachable or scrollable by keyboard (axe scrollable-region-focusable on the board and the overview at 1440 and 390) | check: wcag-2-1-1-keyboard | stage: qa | fixed
- src/components/work-mode/transcript.tsx:67 - "Jump to bottom" removes itself when used, so keyboard focus drops to body (read from code, older than this change) | check: wcag-2-4-3-focus-order | stage: components | open

screens: docs/screenshots/work-qa/{home,dashboard,agents,connections,console,hub-admin,hub-repos,new,projects,tasks,job,project}-{desktop,phone}.png (desktop 1440, phone 390; 320 checked without shots); docs/screenshots/life-qa/calendar-focus-{desktop,phone}.png (1440, 390); docs/screenshots/pm-chat-qa/long-chat-{board,overview}-{desktop,phone}.png (1440, 390)
checks: tests/e2e/work-mode-overview.spec.ts (long chat: axe, keyboard scroll, 2px focus outline), wcag-2-4-7-focus-visible, whatwg-tabindex, wcag-2-4-3-focus-order, apg-tabs, tests/e2e/life-calendar.spec.ts, tests/e2e/life-qa.spec.ts, wcag-1-4-10-reflow, wcag-4-1-2-name-role-value, wcag-2-1-1-keyboard, wcag-2-5-8-target-size-minimum, wcag-3-1-1-language-of-page, axe-target-size, axe-html-has-lang, tests/e2e/work-qa.spec.ts (console, overflow, one h1, lang, axe serious/critical x 1440/390/320); check-page not run: the UI is React, there is no static html
