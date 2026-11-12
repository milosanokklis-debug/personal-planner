# Run: rebrand — rename the visible product name to "Golem Planner"

Brief: docs/handoff/rebrand.md (canonical: issue #11). Branch: sup-rebrand. Mode: pr. Base: main at 19356f3.
Pre-flight: Basic Memory ok.

## Decided
- Visible-text rebrand only. No renames of repo, dirs, DB files, env vars, cookies, routes, package name, identifiers (`PlannerContext`, `runPlanner`...).
- The Google calendar stays named "Planner" (`summary` lookup in src/lib/integrations/google/planner-calendar.ts and calendar.ts is unchanged), so linked accounts never get a second calendar. Say so in the PR. UI copy that names that calendar ("Planner calendar host", "Planner host") also stays, it names the calendar.
- TOTP: authenticator label and issuer become "Golem Planner" (user-visible in the authenticator app). The secret is unchanged, so enrolled users keep working. Update tests asserting the old string.
- No README.md exists; docs only: docs/setup-google.md gets a Branding-step line telling the owner to set the Google app name to "Golem Planner"; docs/setup-canvas.md purpose example "Golem Planner"; docs/agent.md and docs/architecture.md titles where they name the product.
- verify.sh has no --only: step checks use `npm run typecheck && npm run lint && npm test`.

## Limits
- Owns: any file with user-visible text or docs naming the product, src/app/layout.tsx, metadata, public/manifest*, docs/**, tests asserting the name. Plus docs/screenshots/rebrand/**.
- No new deps, no secrets, no force-push, no push to main, no skipped gates.

## Steps
### 1. Rename visible text — status: done
Goal: every user-visible product name reads "Golem Planner".
Files: src/app/layout.tsx (title), src/app/login/page.tsx, src/components/shell/brand.tsx, src/lib/auth/totp.ts, 2FA/sign-in screens, empty states, any manifest/favicon alt, docs per Decided; grep `-i planner` across src/ and docs/ (excluding docs/handoff) and classify each hit as product name vs calendar/identifier/ordinary word.
Accept:
- AC-1.1 Given the app, when /login renders, then the heading and `<title>` read "Golem Planner".
- AC-1.2 Given src/ and docs/ (not handoff), when grepped for the product name as a standalone "Planner", then every remaining hit is the Google calendar name, a code identifier or the ordinary word.
- AC-1.3 Given an existing linked account, when the planner calendar is looked up, then the "Planner" summary lookup is unchanged.
Tests: tests/core/twofactor.test.ts
TDD: exempt (text rebrand; existing tests stay green)
Verifier: standard
Verify: npm run typecheck && npm run lint && npm test
Deps: none
Owns: src/app/**, src/components/shell/**, src/lib/auth/totp.ts, docs/**, tests/core/twofactor.test.ts, public/**
Status: done (commit 2cef92a; reviewer + simplicity ran, tests 845 pass)

### 2. Screenshots — status: done
Goal: screenshots of /login and the main calendar page at 1440x900 and 390x844 under docs/screenshots/rebrand/ (Playwright, local dev server, seeded test user; no real creds).
Accept:
- AC-2.1 Given the dev server, when screenshots are taken, then four PNGs exist and show "Golem Planner".
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/rebrand
Deps: 1
Owns: docs/screenshots/rebrand/**
Status: done (commit 0ca58ca; finish pass ba48f32: verify.sh green, both reviewers no blockers)

## Decisions log
- Sonnet tier, mechanical: one orchestrator per step.
