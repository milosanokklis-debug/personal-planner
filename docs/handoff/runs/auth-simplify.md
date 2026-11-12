# Run: auth-simplify — Google-only sign-in, linked accounts sign in to the same user, /privacy and /terms

Brief: docs/handoff/auth-simplify.md (canonical: issue #15). Branch: sup-auth-simplify. Mode: pr. Base: origin/main at 4102db6 (includes rebrand #12).
Pre-flight: Basic Memory ok; orchestrator spawned coder + reviewer OK; gh auth ok; origin reachable.

## Decided
- The brief's `src/app/(auth)/**` does not exist; the sign-in pages live at `src/app/login/**` and `src/app/2fa/**`. Those are treated as the "(auth)" pages.
- `src/middleware.ts` does not exist; Next 16 uses `src/proxy.ts` (core decision). It is the route guard to edit.
- 2FA removal: delete src/lib/auth/{totp,recovery,trusted-devices}.ts, src/app/api/auth/2fa/**, src/app/2fa/**, the 2FA parts of settings/security; drop `markSessionVerified` and the `mfaVerifiedAt` gate. A session row is signed-in on creation.
- Migration `auth-0001-drop-2fa.sql` (forward-only): `DROP TABLE IF EXISTS trusted_devices; recovery_codes; totp_credentials`. `auth_sessions.mfa_verified_at` is KEPT and ignored (other parts' tests still insert it; dropping it is not needed for safety). No other table is touched.
- "Signed-in devices": Settings › Security lists the user's `auth_sessions` rows (user agent, created, last seen, "this device" marker) with revoke one / revoke all others. API: `GET/POST /api/auth/sessions` (POST `{id}` or `{allOthers:true}`), same-origin check via src/lib/auth/origin.ts, only the caller's own rows. Settings link text becomes "Security & devices".
- Session stays: signed httpOnly cookie, 30 days sliding, 90-day hard cap, `getSession()` re-checks the owner user's email against ALLOWED_EMAILS on every request (unchanged).
- Sign-in user resolution, in order: (a) `linked_accounts` row with provider='google' and external_id = Google `sub` → its user_id; (b) `users.google_sub` = sub → that user; (c) neither: allowed only if the email is in ALLOWED_EMAILS, then create the user (current upsert). Never attach by email alone (a different `sub` with a known email is not merged); never create a second user for a linked `sub`.
- Allow rule: a linked secondary account's access follows its owner user's allowed status (owner's primary email in ALLOWED_EMAILS). If the owner is removed from the allowlist, signing in with the linked account is rejected `not_allowed` and existing sessions die (getSession already does this).
- Sign-in uses scopes openid/email/profile only, so the sign-in callback never writes `linked_accounts` tokens. Updating the owner's users row (name/picture) happens only for path (b)/(c), not when signing in through a linked account.
- Support email: env var `SUPPORT_EMAIL` (added to .env.example); /privacy and /terms show it, or "the owner of this server" when unset.
- verify.sh has no `--list`/`--only`. Step checks: targeted `npx vitest run <files>` plus `npm run typecheck && npm run lint && npm run build` (core lesson: build must be in step checks). Full `scripts/verify.sh` at batch merges and Finish.

## Limits
- Owns (brief): src/lib/auth/**, src/app/api/auth/**, src/app/(auth)/** (= src/app/login/**, src/app/2fa/**), src/app/(app)/settings/**, src/app/privacy/**, src/app/terms/**, src/middleware.ts (= src/proxy.ts), tests/core/auth*, migrations prefixed auth-*, docs/setup-google.md, docs/architecture.md, the "You can also sign in with this account." line in src/app/(app)/accounts/**. Plus: docs/screenshots/auth-simplify/**, .env.example (SUPPORT_EMAIL line), and the 2FA-only tests listed per step (see Q1).
- Do not touch the Assistant files (assistant-cli part runs in parallel): src/app/(app)/assistant/**, src/app/api/assistant/**, src/lib/assistant/**, src/lib/planner/assistant*.
- No new deps, no secrets, no force-push, no push to main, no skipped gates. No real Google credentials; tests mock Google.

## Steps
### 1. Remove the app's own 2FA; add signed-in devices — status: done
branch: auth-step1
Result: RED 294b710, GREEN cb46712 (tests unchanged since RED), reviewer + simplicity ran, VERDICT PASS (verifier). Merged 5fe291f. Out-of-Owns change accepted: src/lib/db/index.ts sorts auth-* migrations right after core-* (fresh DBs otherwise ran auth-0001 before core-0001). Nits left for Finish: stale mfa_verified_at in session.ts Row type; settings page and GET /api/auth/sessions sort differently.
batch: 1
Goal: Google sign-in creates a usable session directly; all TOTP/recovery/trusted-device code, pages, routes and tables are gone; Settings › Security lists and revokes signed-in sessions.
Files: src/lib/auth/session.ts, src/lib/auth/{totp,recovery,trusted-devices}.ts (delete), src/lib/auth/origin.ts, src/app/api/auth/2fa/** (delete), src/app/api/auth/sessions/route.ts (new), src/app/api/auth/google/callback/route.ts (drop trusted-device / redirect to /calendar), src/app/2fa/** (delete), src/app/(app)/settings/**, src/proxy.ts, src/lib/db/migrations/auth-0001-drop-2fa.sql, tests.
Accept:
- AC-1.1 Given an allowlisted Google sign-in, when the callback completes, then a session cookie is set and the response redirects to /calendar (no /2fa).
- AC-1.2 Given a fresh session row with mfa_verified_at NULL, when getCurrentUser/requireUser/requireApiUser run, then they return the user (no 2FA gate).
- AC-1.3 Given the codebase, when grepped, then no src file references totp, recovery codes, trusted devices, /2fa or /api/auth/2fa; /2fa is not in the proxy matcher.
- AC-1.4 Given a DB with rows in all tables, when auth-0001 runs, then totp_credentials, recovery_codes and trusted_devices are gone and every other table's rows are intact.
- AC-1.5 Given a user with 2 sessions, when GET /api/auth/sessions, then both are listed with the current one marked; POST {id} revokes that row only; POST {allOthers:true} keeps only the current one; another user's id is a no-op/404; cross-origin POST is 403; no session is 401.
- AC-1.6 Given Settings › Security, when rendered, then a "Signed-in devices" card lists sessions with revoke buttons and no 2FA/recovery/trusted-device UI.
- AC-1.7 Given an allowlisted user removed from ALLOWED_EMAILS, when they make a request, then the session is deleted and they are signed out (unchanged behaviour, still tested).
Tests: tests/core/auth.test.ts, tests/core/auth-sessions.test.ts, tests/core/auth-migration.test.ts, tests/core/auth-hardening.test.ts, tests/core/fixups.test.ts, tests/core/fixups2.test.ts, tests/core/gate.test.tsx, tests/core/db.test.ts
Test notes: auth-sessions and auth-migration are new. Delete tests/core/twofactor.test.ts; remove the 2FA blocks of fixups, fixups2, auth-hardening and gate; update the db.test.ts table list.
TDD: required
Verifier: independent
Verify: npx vitest run tests/core tests/sync tests/planner && npm run typecheck && npm run lint && npm run build
Deps: none
Owns: src/lib/auth/**, src/app/api/auth/**, src/app/2fa/**, src/app/(app)/settings/**, src/app/(app)/layout.tsx, src/proxy.ts, src/lib/db/migrations/auth-*, tests/core/auth*, tests/core/twofactor.test.ts, tests/core/fixups.test.ts, tests/core/fixups2.test.ts, tests/core/gate.test.tsx, tests/core/db.test.ts, and (per Q1) the 2FA assertions in tests/sync/google-oauth.test.ts, tests/sync/google-oauth-scopes.test.ts, tests/planner/api.test.ts, tests/planner/assistant.test.ts
Status: todo

### 2. Sign in with any linked Google account → same user — status: done
Result: RED a27e695, GREEN fb4cf21, fae9761 (two linkers of one sub → not_allowed). Verifier FAIL 1: a sub that is user V's primary and linked by U let V in as U. Fixed: RED e944aa9, GREEN 800d89c (collision → not_allowed). Verifier re-run: VERDICT PASS at 800d89c. Reviewer ran on both; simplicity ran on the main change (the 2-line fix gets it at Finish).
batch: 2
Goal: the sign-in callback resolves the user by linked Google `sub` first, then users.google_sub, then allowlist-create; linked accounts follow the owner's allowed status; accounts page says so.
Files: src/app/api/auth/google/callback/route.ts, src/lib/auth/** (a small resolveSignInUser helper), src/app/(app)/accounts/account-card.tsx (one line), tests.
Accept:
- AC-2.1 Given an allowlisted primary email, when it signs in, then it lands as its user id (and a second sign-in reuses the same id).
- AC-2.2 Given a Google account linked to user U (linked_accounts provider=google external_id=sub2) whose email is NOT in ALLOWED_EMAILS, when it signs in, then the session belongs to U's id and no new users row exists.
- AC-2.3 Given an unknown, unlinked, unallowed account, when it signs in, then it is redirected /login?error=not_allowed and no user or session is created.
- AC-2.4 Given U's primary email removed from ALLOWED_EMAILS, when U's linked secondary signs in, then it is rejected not_allowed (linked access follows the owner).
- AC-2.5 Given a linked account with stored encrypted tokens, when it is used to sign in, then linked_accounts tokens, status and U's users row (email/name/picture/google_sub) are unchanged.
- AC-2.6 Given a known email but a different `sub` that is not linked, when it signs in and the email is allowlisted, then it does not merge into the existing user by email (it is resolved by sub only).
- AC-2.7 Given the Accounts page with a linked Google account, when rendered, then the card shows "You can also sign in with this account."
Tests: tests/core/auth-linked-signin.test.ts (new), tests/core/auth.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/core tests/sync && npm run typecheck && npm run lint && npm run build
Deps: 1
Owns: src/app/api/auth/google/**, src/lib/auth/**, src/app/(app)/accounts/account-card.tsx, tests/core/auth*
Status: todo

### 3. Public /privacy and /terms pages + sign-in footer links — status: done
batch: 1
Goal: static, signed-out, plain-language privacy policy and terms, linked from the sign-in page footer, styled with the existing tokens/components.
Files: src/app/privacy/page.tsx, src/app/terms/page.tsx, src/app/login/page.tsx (footer links), .env.example (SUPPORT_EMAIL), tests.
Accept:
- AC-3.1 Given no session, when /privacy and /terms render, then they return content (no redirect; not in the proxy matcher) with titles "Privacy Policy" and "Terms of Service".
- AC-3.2 Given /privacy, when read, then it states: single-owner self-hosted app; Gmail read-only; Calendar read plus writes only to its own "Planner" calendar; data stays on the owner's server; tokens encrypted at rest; how to revoke (Google account permissions page + remove account in the app); no data sold or shared; the Google API Services User Data Policy / Limited Use statement; contact = SUPPORT_EMAIL.
- AC-3.3 Given SUPPORT_EMAIL unset, when the pages render, then they show a fallback and do not crash.
- AC-3.4 Given /login, when rendered, then its footer links to /privacy and /terms.
Tests: tests/core/legal-pages.test.tsx (new)
TDD: required
Verifier: standard
Verify: npx vitest run tests/core/legal-pages.test.tsx && npm run typecheck && npm run lint && npm run build
Deps: none
Owns: src/app/privacy/**, src/app/terms/**, src/app/login/**, .env.example, tests/core/legal-pages.test.tsx
branch: auth-step3
Status: done, merged 712c910 (RED 3c5f1bb, lock checked; commit 461e224; reviewer + simplicity ran; privacy discloses the Assistant sends data to Anthropic; pages force-dynamic for SUPPORT_EMAIL)

### 4. Docs — status: done
branch: auth-step4
Result: commit d894658, reviewer ran (no blockers; nits for Finish: architecture.md ~143 wording). Merged.
batch: 3
Goal: docs/setup-google.md and docs/architecture.md describe the new auth.
Accept:
- AC-4.1 Given the docs, when read, then: no app 2FA; recommend Google 2-Step Verification on every account; linked accounts can sign in to the same user (rule from Decided); how to publish the app "In production"; publishing needs no verification for personal use (unverified warning + ~100-user cap remain); verification for restricted gmail.readonly needs privacy policy, homepage, domain verification and a paid security assessment, so not recommended; Workspace admins may block unverified apps (use ICS fallback); where to paste the /privacy and /terms URLs in Branding; SUPPORT_EMAIL.
- AC-4.2 Given the docs, when grepped for TOTP/2FA/recovery codes/trusted devices, then only the "no app 2FA" statement remains.
Tests: none
TDD: exempt (docs)
Verifier: standard
Verify: grep -n -i "totp\|recovery code\|trusted device" docs/setup-google.md docs/architecture.md
Deps: 1, 2, 3
Owns: docs/setup-google.md, docs/architecture.md
Status: todo

### 5. Screenshots — status: done
branch: auth-step5
Result: commit cbbcce0, 8 PNGs, no horizontal scroll at 390px, design-auditor no blockers (minor: small muted back link, login alert band, Unlink wraps on phone). Merged. `next dev` re-adds a nextjs-agent-rules block to AGENTS.md; not committed.
batch: 3
Goal: screenshots of /login, /privacy, /accounts and Settings › Security at 1440x900 and 390x844 under docs/screenshots/auth-simplify/ (Playwright MCP, local dev server, seeded test user; no real creds).
Accept:
- AC-5.1 Given the dev server, when screenshots are taken, then 8 PNGs exist and show the sign-in footer links, the privacy page, the accounts "also sign in" line and the signed-in devices card; no horizontal scroll at phone width.
Tests: none
TDD: exempt (screenshots)
Verifier: standard
Verify: ls docs/screenshots/auth-simplify
Deps: 1, 2, 3
Owns: docs/screenshots/auth-simplify/**
Status: todo

## Questions
- Q1 (to controller): removing the 2FA gate breaks one assertion each in tests/sync/google-oauth.test.ts ("without a 2FA-verified user"), tests/sync/google-oauth-scopes.test.ts, tests/planner/api.test.ts and tests/planner/assistant.test.ts (AC-6.4 "pre-2FA session returns 401"; assistant-cli owns that file). Recommendation: step 1 edits only those 2FA assertions (rewrite to "no session → 401/login"), and Finish merges origin/main to resolve any overlap with assistant-cli.

## Decisions log
- verify.sh has no --list/--only; targeted vitest + typecheck/lint/build per step.
- Baseline: scripts/verify.sh green on 4102db6 (60 files, 845 tests).
- Step 2: a linked Google account may sign in whatever its sync status (active or reconnect-needed): the link proves who owns that Google identity, and sign-in does not use sync tokens. Removing the account on the Accounts page deletes the link, which ends sign-in through it. A sub linked by two users fails closed (not_allowed).
- inbox 16:34 / A 1: yes — step 1 rewrites only the pre-2FA assertions in tests/sync/google-oauth*, tests/planner/api.test.ts, tests/planner/assistant.test.ts as no-session checks. assistant-cli #14 already merged; origin/main merged into this branch (b9df72a). tests/planner/assistant-cli.test.ts only inserts mfa_verified_at (column kept), no edit needed.
