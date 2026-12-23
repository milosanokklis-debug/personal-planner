# Work side QA (/ and /ops/work-mode/*)

Spec: `tests/e2e/work-qa.spec.ts` (12 screens x 1440, 390, 320 = 36 cases): `/`, dashboard, agents, connections, console, hub-admin, hub-repos, new, projects, tasks, a job (`job-w2`) and a project (`proj-2`) from the mock hub. Each checks: no console error/pageerror, no horizontal overflow, one h1, `lang`, axe (wcag2a/aa, 2.1 aa, 2.2 aa) no serious/critical. Screenshots: `docs/screenshots/work-qa/<screen>-{desktop,phone}.png` (24 files).

| Screen | Before | Fix |
|---|---|---|
| hub-admin (x3) | axe `aria-required-attr`: a usage meter with an unknown percent had no `aria-valuenow` | `usage-panels.tsx`: value 0 with `aria-valuetext="unknown"` |
| hub-admin 320 | axe `scrollable-region-focusable` (tables that scroll sideways); `target-size` (fix-job and PR links) | `tabIndex={0}` + focus ring on the 5 scrolling table wrappers; `min-h-6` on the finding links |
| hub-repos (x3) | timeout: the mock hub lacked `/v1/settings/hub-repos` | route added to `tests/e2e/mock-hub.mjs` |
| the rest | pass | - |

Failed before the fixes: 6 cases (hub-admin x3, hub-repos x3) plus the 320 hub-admin faults once the mock existed. All 36 pass after. Unit tests (written first, red before): `usage-panels-ui`, `hub-admin-ui`, `hub-admin-auditors-ui`.

## Flows (`tests/e2e/work-qa-flows.spec.ts`)
Both need `PLANNER_ENABLED=1` (`/accounts` and `/api/questions` are planner routes, hidden by default); without it they skip. Run: `PLANNER_ENABLED=1 npx playwright test work-qa-flows`. Both pass.
- **Canvas**: the card shows Canvas failing; the owner adds the feed in `/accounts` (Add Canvas feed sheet); the add starts a plan run that syncs it; the account shows Active with a last sync; the assignment shows on `/life/calendar` (month); after the hub gets the report (`/__mock/feeds-ok` stands in for it) the dashboard "Canvas and email" card shows Canvas ok. The feed is a fixture served by `tests/e2e/stub-net.cjs` (preloaded via `NODE_OPTIONS`, only host `198.51.100.7`), no network. The e2e env got a dummy `TOKEN_ENCRYPTION_KEY`, as the sheet fails without one.
- **Email**: a seeded email item and open question are answered; the answer is stored (`answered`, `required`) and the card shows the `school` mailbox ok with no console errors. The answer goes through `POST /api/questions/:id`, the route the question cards call, because no screen mounts them.

## Known gaps (not fixed)
- By decision, not a gap: the planner never asks triage questions (owner, 2026-11-13, [calendar-merge.md](../handoff/calendar-merge.md)). No screen and no chat answers questions; `/questions` redirects to `/calendar` and `QuestionStack` is unused.
- Sync health reaches the card only through the hub; the planner's own sync is not tied to it in e2e (mock stands in).
- Axe does not check hover/focus contrast; no manual screen-reader pass. `check-page` not run: React app, no static html.
- Guarded phase-2 library files untouched.

## Suites
- `npm run lint`: 0 errors (112 pre-existing warnings). `npm run typecheck`, `node scripts/check-isolation.mjs`: pass.
- `npm test`: 3784 pass, 3 fail: `tests/planner/agent-cli-isolation.test.ts` AC-1.4 (sandbox home has `/home/agent/.claude`; known).
- `npm run e2e`: 132 pass, 11 skip (planner-only, incl. the 2 flows), 3 fail: `work-mode-projects.spec.ts:52` and `work-mode-usage.spec.ts:38` (known sandbox failures) and `hub-admin.spec.ts:15`, a first-compile dev-server flake: the spec passes on its own (5/5 twice, once after a failed run). `PLANNER_ENABLED=1 npx playwright test work-qa-flows`: 2 pass.
- New: `tests/e2e/stub-net.cjs`, `NODE_OPTIONS` and a dummy `TOKEN_ENCRYPTION_KEY` in `playwright.config.ts`; `scripts/ui_qa.py`, `ui_tokens.py` copied in.
