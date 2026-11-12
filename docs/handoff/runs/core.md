# Run: core — app skeleton, data model, accounts, scheduler

Brief: docs/handoff/core.md (canonical: issue #2). Branch: sup-core. Mode: pr. Draft PR: https://github.com/milosanokklis-debug/personal-planner/pull/6
Pre-flight: Basic Memory ok; agent spawn probe ok (coder, reviewer); origin + gh auth ok.

## Decided (applies to every step)
- Node 22, Next.js current stable (App Router, TypeScript, `src/` dir, `@/*` alias). Check its docs with context7 before using an API (e.g. middleware vs proxy file name).
- Website only: a responsive web app. No PWA manifest, no service worker, no native app.
- Dependencies are all installed in step 1 (better-sqlite3, arctic, croner, tailwindcss v4, shadcn/ui's deps, vitest, eslint). Later steps do not edit package.json; a missing dep is a needs-decision.
- Tests: vitest, files under `tests/core/*.test.ts(x)`. package.json scripts `lint` (eslint flat config), `typecheck` (`tsc --noEmit`), `test` (`vitest run`); scripts/verify.sh already runs those three.
- DB: `better-sqlite3`, no ORM. Plain SQL migrations in `src/lib/db/migrations/*.sql`, applied in file-name order and recorded in a `_migrations` table. Core's file: `core-0001-init.sql`. Later parts add `sync-*.sql`, `planner-*.sql`, `goals-*.sql`. DB path from `DATABASE_PATH` (default `./data/planner.db`); tests use `:memory:`.
- Table names: users, auth_sessions (login cookies), linked_accounts, calendars, events, email_items, goals, todos, planned_sessions (planned blocks), streaks, memories, agent_runs. Times are stored as ISO-8601 UTC text; ids are text (random UUID).
- Crypto: AES-256-GCM with node:crypto, key = 32 bytes base64 in `TOKEN_ENCRYPTION_KEY`; output `v1:<iv>:<tag>:<ciphertext>` base64.
- Auth: Google OpenID login (scopes openid email profile) with `arctic` (PKCE + state cookie), our own `auth_sessions` table (store sha256 of a random token; httpOnly, Secure in prod, SameSite=Lax cookie; 30-day sliding expiry). `ALLOWED_EMAILS` (comma list) gates sign-in; unset or empty = nobody may sign in. Login needs no Gmail/Calendar scopes; account linking is the sync part's job. Tests mock Google; the owner checks live login after merge.
- 2FA (controller DECISION): every user passes TOTP after Google sign-in, enrolled at first login, plus 10 one-time recovery codes; no SMS. TOTP is RFC 6238 on node:crypto (no TOTP library); the QR code uses the `qrcode` package (added in step 6). "Trust this device" = signed httpOnly cookie that skips 2FA on that device for 30 days; trusted devices are listed and revocable in Settings › Security. A session counts as signed in only after 2FA (`auth_sessions.mfa_verified_at`).
- Per-user data (controller DECISION): linked accounts, goals and settings live server-side per user (user_settings table), so every signed-in device sees the same data. Nothing user-owned lives only in localStorage.
- Scheduler: `croner` with timezone `America/New_York` at 06:00, 12:00, 18:00. Started once from `src/instrumentation.ts` (nodejs runtime only, guarded against double start). Per user: `runSync(user)` then `runPlanner(user)`; each run recorded in agent_runs (kind, status running|ok|error|skipped, started_at, finished_at, error, summary JSON). A user with a run already `running` is skipped.
- Seams: core writes `src/lib/integrations/index.ts` (exports `runSync`, stub returns skipped) and `src/lib/planner/index.ts` (exports `runPlanner`, stub). Contract types live in `src/lib/scheduler/contracts.ts`. Sync and planner replace the stub bodies, never the contract file.
- Placeholder pages (one `page.tsx` each) for To-do, Goals (tabs Goals/Necessities/Jobs/Work), Accounts, Assistant, Memory: the owning parts replace them.
- UI kit: shadcn/ui on Tailwind CSS v4, components in `src/components/ui/**`, themed with the Northlane tokens below. Sync, planner and goals reuse these tokens and the shell/calendar components. No calendar library.
- Northlane look (reference: https://kombai.com/gallery/inspirations/calendar-web-8/ , live page https://agent.kombai.com/kombai-inspiration-library/app-pages/calendar/web/8/index.html — open it and match layout, palette and type scale; this is a style reference, never copy its brand name or logo). Dark fintech dashboard: near-black navy canvas, left sidebar nav, periwinkle-violet highlight, white pill CTA, Weekly/Monthly/Yearly segmented tabs, month grid with a highlighted week band, blurred stat cards.
  Tokens (measured): canvas #0A0D16, sidebar #10141F, surface #161B29, surface-2 #1D2334, border #232A3C, border-strong #2A3145, text #F4F5F8, text-muted #B7BCCA, text-subtle #7B8296, accent #A596FF, accent-strong #8B7BF7, accent-band = accent at ~25% alpha, success #3ECF8E, danger #F4685A, cta-bg #FFFFFF, cta-fg #1A1A1A, overlay rgba(6,8,14,.6), blur 3px. Font: system stack (-apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif). Type scale px: 11.5, 12, 12.5, 13.5, 14.5 (body), 15, 19, 24, 26, 34 (page title, 700). Radii: 9, 11, 16, 20, 22, pill 999. Dark is the only theme.

## Limits (from the brief)
- Stay inside Owns: package.json, lockfile, config files at repo root, Dockerfile, docker-compose.yml, .env.example, src/app/layout*, src/app/(app)/calendar/**, src/app/(app)/settings/**, src/app/api/auth/**, src/app/api/runs/**, src/lib/db/**, src/lib/auth/**, src/lib/scheduler/**, src/lib/crypto/**, src/components/shell/**, src/components/calendar/**, docs/architecture.md. Plus (controller A1, A3) src/components/ui/**, src/lib/utils.ts, the seam/placeholder files named in Decided, and what a Next app needs to run (src/app/page.tsx, globals.css, login page, 2FA pages src/app/2fa/**, instrumentation, middleware, tests/core/**) — logged under Decisions.
- Later parts add schema only as new migration files prefixed with their slug; core's schema covers all tables now.
- Never commit secrets; `.env.example` holds placeholders only (ALLOWED_EMAILS empty). Never read `.env*` files.
- No live Google calls in tests or CI.
- No force-push, no push to main, no skipped gates.

## Steps

### 1. Scaffold the Next.js app, checks and all dependencies
Goal: a Next.js + TypeScript app with lint, typecheck and test scripts that pass, a minimal root layout/page, and every runtime/dev dependency core needs installed.
Files: package.json, package-lock.json, tsconfig.json, next.config.ts, eslint.config.mjs, vitest.config.ts, postcss.config.mjs, .gitignore, src/app/layout.tsx, src/app/page.tsx, src/app/globals.css, tests/core/smoke.test.ts
Accept:
- AC-1.1 Given a clean checkout, when `scripts/verify.sh` runs, then lint, typecheck and test all run and pass (output shows vitest ran at least one test).
- AC-1.2 Given the app, when `npm run build` runs, then it exits 0 with Next output mode `standalone`.
- AC-1.3 Given package.json, then dependencies include better-sqlite3, arctic, croner, tailwindcss v4 and shadcn/ui's runtime deps (class-variance-authority, clsx, tailwind-merge, lucide-react), and `.gitignore` covers node_modules, .next, data/, .env*.
Tests: tests/core/smoke.test.ts
TDD: exempt (scaffold and config)
Verifier: standard
Verify: scripts/verify.sh && npm run build
Deps: none
Owns: package.json, package-lock.json, tsconfig.json, next.config.ts, eslint.config.mjs, vitest.config.ts, postcss.config.mjs, .gitignore, src/app/layout.tsx, src/app/page.tsx, src/app/globals.css, tests/core/smoke.test.ts
Status: done (7837310, batch 1; Next 16.4.6; follow-ups: vitest ESM-as-CJS warning, @types/better-sqlite3 ^9 vs runtime 13 — fold into step 3)

### 2. Design system: shadcn/ui with Northlane tokens
Goal: shadcn/ui set up on Tailwind v4 with the Northlane tokens as CSS variables and Tailwind theme values, plus the shared primitives the shell, calendar and later parts reuse.
Files: components.json, src/app/globals.css, src/lib/utils.ts, src/components/ui/** (button incl. white pill CTA variant, card incl. blurred stat-card variant, tabs as a segmented control, dialog, input, label, badge, separator, tooltip, dropdown-menu, avatar, scroll-area), tests/core/ui.test.tsx
Accept:
- AC-2.1 Given globals.css, then every token in Decided exists as a CSS variable and maps to Tailwind theme names (bg-canvas, bg-surface, text-muted, text-accent, border-border, etc.), and body uses canvas background, text color and the system font stack.
- AC-2.2 Given `<Button variant="cta">`, then it renders a pill (rounded-full) with white background and dark text; given `<Tabs>` with Weekly/Monthly/Yearly, then the active tab is marked (aria-selected / data-state=active).
- AC-2.3 Given `<Card variant="stat">`, then it has the backdrop blur class and surface background.
Tests: tests/core/ui.test.tsx
TDD: exempt (visual UI; ui.test.tsx is a smoke render test)
Verifier: standard
Verify: npx vitest run tests/core/ui.test.tsx && scripts/verify.sh
Deps: 1
Owns: components.json, src/app/globals.css, src/lib/utils.ts, src/components/ui/**, tests/core/ui.test.tsx
Status: done (batch 2, branch: worktree-agent-ab5adb89a05e66deb merged, commit cf5ff82; also renamed vitest.config.mts; @types/better-sqlite3 stays ^9.6 — no 13.x types exist; not yet checked in a browser)

### 3. Database, migrations and full schema
Goal: open the SQLite DB, run migrations idempotently, and create every table all parts need, with typed row types and a few core helpers.
Files: src/lib/db/** (index.ts: `getDb()`, `openDb(path)`, `migrate(db)`; types.ts: row types; migrations/core-0001-init.sql), tests/core/db.test.ts
Accept:
- AC-3.1 Given an empty `:memory:` DB, when `migrate(db)` runs, then tables users, user_settings, auth_sessions, totp_credentials, recovery_codes, trusted_devices, linked_accounts, calendars, events, email_items, goals, todos, planned_sessions, streaks, memories, agent_runs exist and `_migrations` lists `core-0001-init.sql`.
- AC-3.2 Given a migrated DB, when `migrate(db)` runs again, then nothing changes and no error is thrown.
- AC-3.3 Given a migrations folder with `core-0001-init.sql` and a later `sync-0001-x.sql`, when `migrate` runs, then both apply in file-name order, each once.
- AC-3.4 Given an event with (user_id, source, external_id) already stored, when an event with the same triple is inserted via `upsertEvent`, then one row remains with the new fields.
- AC-3.5 Given a user row, when that user is deleted, then their user_settings, auth_sessions, totp_credentials, recovery_codes, trusted_devices, linked_accounts, events, goals, todos, planned_sessions, memories and agent_runs rows are gone (ON DELETE CASCADE, foreign_keys on).
- AC-3.6 Given goals, when a row is inserted with kind outside personal|necessity|job|work|homework|gym|other, then the insert fails (CHECK constraint).
Tests: tests/core/db.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/core/db.test.ts && scripts/verify.sh
Deps: 1
Owns: src/lib/db/**, tests/core/db.test.ts
Status: done (batch 2, branch: worktree-agent-a7405c97bef5e0f3b merged; fix 0d27b41 red 95063d8; VERDICT PASS. Minor: cascade test skips calendars/email_items/streaks; MIGRATIONS_DIR uses cwd → step 10 keeps WORKDIR so cwd resolves)
Schema notes: users(google_sub unique, email, name, picture); user_settings(user_id unique, timezone default 'America/New_York', prefs JSON — all per-user settings live here, server-side, so every device sees the same data); auth_sessions(token_hash unique, expires_at, mfa_verified_at nullable, user_agent, last_seen_at); totp_credentials(user_id unique, secret_enc, confirmed_at nullable, last_used_step, failed_attempts, locked_until); recovery_codes(code_hash, used_at nullable); trusted_devices(token_hash unique, label, user_agent, created_at, last_used_at, expires_at, revoked_at nullable); linked_accounts(provider google|canvas|ics, account_email, scopes, access_token_enc, refresh_token_enc, expires_at, meta JSON, status, last_sync_at, last_error; unique user+provider+external id); calendars(linked_account_id, external_id, name, color, included, sync_token); events(source, external_id, calendar_id nullable, title, start, end, all_day, location, description, raw JSON, unique user+source+external_id); email_items(linked_account_id, message_id unique per account, thread_id, sender, subject, received_at, snippet, extracted JSON); goals(kind, title, notes, duration_min, frequency JSON, preferred_times JSON, constraints JSON, deadline, priority, active); planned_sessions(goal_id nullable, title, start, end, status planned|done|skipped|moved, locked, source agent|user|deterministic, external_event_id); todos(session_id nullable, goal_id nullable, title, done_at, due, carried_from); streaks(goal_id nullable = overall, current, best, last_day, freeze_used_week); memories(kind decision|boundary|preference, content, pinned, source user|agent, status active|proposed|rejected); agent_runs(kind sync|planner|scheduled, trigger cron|manual, status, started_at, finished_at, error, summary JSON). Every table has id, user_id (except users), created_at, updated_at.

### 4. Token encryption helper
Goal: `encrypt(plain)` / `decrypt(blob)` for tokens at rest, key from env.
Files: src/lib/crypto/index.ts, tests/core/crypto.test.ts
Accept:
- AC-4.1 Given a valid key, when a string is encrypted then decrypted, then the original comes back and the blob starts with `v1:`.
- AC-4.2 Given the same plaintext encrypted twice, then the two blobs differ (random IV).
- AC-4.3 Given a blob with one changed byte, when decrypted, then it throws.
- AC-4.4 Given `TOKEN_ENCRYPTION_KEY` missing or not 32 bytes, when encrypt is called, then it throws an error naming the variable (and never the value).
Tests: tests/core/crypto.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/core/crypto.test.ts && scripts/verify.sh
Deps: 1
Owns: src/lib/crypto/**, tests/core/crypto.test.ts
Status: done (batch 2, branch: worktree-agent-abae02f9476002cf9, commit 107fe24, red d0a56ad, VERDICT PASS)

### 5. Google sign-in and sessions
Goal: users sign in with Google; a DB-backed session cookie; `getCurrentUser()`/`requireUser()`; sign-out; unauthenticated app routes redirect to /login. The login page uses the Northlane tokens and primitives (centered card on the canvas, white pill "Continue with Google").
Files: src/lib/auth/**, src/app/api/auth/** (google/route.ts start, google/callback/route.ts, signout/route.ts), src/app/login/page.tsx, src/middleware.ts (or proxy.ts per the installed Next version), tests/core/auth.test.ts
Accept:
- AC-5.1 Given GET /api/auth/google, then it redirects (302/307) to accounts.google.com with scope `openid email profile`, a state, and PKCE code_challenge, and sets httpOnly state/verifier cookies.
- AC-5.2 Given a callback whose state does not match the cookie, then it returns 400 and creates no session.
- AC-5.3 Given a valid callback (Google token/userinfo exchange mocked) for an email in ALLOWED_EMAILS, then a users row (and its user_settings row) is created or updated by Google `sub`, an auth_sessions row stores only a hash of the token with mfa_verified_at null, an httpOnly SameSite=Lax session cookie is set, and the user is sent to /2fa (step 6 adds the 2FA gate and the trusted-device skip).
- AC-5.4 Given a valid callback for an email not in ALLOWED_EMAILS (or ALLOWED_EMAILS unset/empty), then no user or session is created and the user is sent to /login with an error.
- AC-5.5 Given a session cookie, when `getCurrentUser()` runs, then it returns the user; given an expired or unknown token, then null.
- AC-5.6 Given POST /api/auth/signout, then the session row is deleted and the cookie cleared; a cross-origin POST (bad Origin) is rejected.
- AC-5.7 Given no session, when /calendar is requested, then it redirects to /login.
Tests: tests/core/auth.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/core/auth.test.ts && scripts/verify.sh
Deps: 2, 3
Owns: src/lib/auth/**, src/app/api/auth/**, src/app/login/**, src/middleware.ts, src/proxy.ts, tests/core/auth.test.ts
Status: done (batch 3, branch: worktree-agent-a9a6196f33dc75605, commit f9e4c54, red 003cb52, VERDICT PASS; minor test gaps: oauth_failed paths, Secure cookie flag → step 6)

### 6. Two-factor auth (TOTP), recovery codes, trusted devices
Goal: every user passes TOTP 2FA after Google sign-in. First login forces enrollment (QR + manual key, confirm with a code, then show 10 one-time recovery codes once). Later logins ask for a code or a recovery code, with a "Trust this device for 30 days" checkbox. Settings › Security lists trusted devices (label from user agent, created, last used) with Revoke and Revoke all, and lets the user regenerate recovery codes. No SMS.
Files: src/lib/auth/** (totp.ts RFC 6238 with node:crypto: SHA-1, 6 digits, 30 s, ±1 step window, replay guard via last used step; recovery.ts; trusted-devices.ts), src/app/api/auth/2fa/** (enroll, verify, recovery, trusted-devices list/revoke), src/app/2fa/** (enroll and verify pages, Northlane styling), src/app/(app)/settings/security/**, src/middleware.ts (or src/proxy.ts), package.json + package-lock.json (add only `qrcode` and `@types/qrcode`), tests/core/twofactor.test.ts
Accept:
- AC-6.1 Given the RFC 6238 SHA-1 test secret `12345678901234567890`, when codes are computed at T=59, 1111111109, 1234567890, then the last 6 digits of 94287082, 07081804, 89005924 come back (287082, 081804, 005924).
- AC-6.2 Given a session that passed Google but not 2FA (auth_sessions.mfa_verified_at null), when any app page or API (other than /2fa and /api/auth/**) is requested, then pages redirect to /2fa and APIs return 401; `requireUser()` treats it as signed out.
- AC-6.3 Given a user without TOTP, when they enroll and confirm a valid code, then the secret is stored encrypted (crypto helper, never plaintext), 10 recovery codes are shown once and stored only as hashes, and the session is marked verified.
- AC-6.4 Given an enrolled user, when a valid current code is submitted, then the session is verified; the same code a second time is rejected (replay); a wrong code is rejected; after 5 wrong codes in 15 minutes further attempts are refused until the window passes.
- AC-6.5 Given an unused recovery code, then it verifies the session once and is marked used; reusing it fails.
- AC-6.6 Given "Trust this device" checked on a successful verify, then an httpOnly, SameSite=Lax, Secure-in-prod cookie is set (random token, HMAC-signed with a key derived by HKDF from TOKEN_ENCRYPTION_KEY; DB keeps only its hash, expires in 30 days), and the next Google sign-in from that browser skips 2FA; an expired, tampered or revoked cookie does not skip 2FA.
- AC-6.7 Given Settings › Security, then the user sees only their own trusted devices and can revoke one or all; revoking via the API for another user's device id returns 404; state-changing 2FA endpoints reject a foreign Origin.
Tests: tests/core/twofactor.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/core/twofactor.test.ts && scripts/verify.sh
Deps: 4, 5
Owns: src/lib/auth/**, src/app/api/auth/**, src/app/2fa/**, src/app/(app)/settings/security/**, src/middleware.ts, src/proxy.ts, package.json, package-lock.json, tests/core/twofactor.test.ts
Status: done (batch 4, branch: worktree-agent-acf9a6c1c3229c5c5, commit 9063803, red 7d0cf7d, VERDICT PASS; merge fix c2ddae3 red fd905bd)

### 7. Scheduler, contracts and stubs
Goal: in-process cron at 06:00/12:00/18:00 America/New_York that runs sync then planner per user and records agent_runs; contract types and stubs for the later parts.
Files: src/lib/scheduler/** (contracts.ts, run.ts `runForUser(user, trigger)` and `runForAllUsers(trigger)`, schedule.ts `startScheduler()` / `nextRuns(from, n)`), src/lib/integrations/index.ts (stub), src/lib/planner/index.ts (stub), src/instrumentation.ts, tests/core/scheduler.test.ts
Accept:
- AC-7.1 Given a fake clock at 2026-11-12T05:00 America/New_York, when the next 3 fire times are computed, then they are 06:00, 12:00, 18:00 ET that day (11:00Z, 17:00Z, 23:00Z).
- AC-7.2 Given fake clocks across DST (2026-03-08 and 2026-11-01), then fire times stay at 06:00/12:00/18:00 local ET (UTC offset changes from -5 to -4 and back).
- AC-7.3 Given a started scheduler and fake timers advanced past 06:00 ET, then `runSync` and `runPlanner` were called once per user, sync before planner.
- AC-7.4 Given a run, then agent_runs gets one row per user with status ok, started_at and finished_at; when runSync throws, the row has status error and the error text, runPlanner still runs, and other users still run.
- AC-7.5 Given a user with an agent_runs row in status running, when a run starts for that user, then it is skipped (status skipped) and the stubs are not called.
- AC-7.6 Given `startScheduler()` called twice, then only one job is scheduled.
Tests: tests/core/scheduler.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/core/scheduler.test.ts && scripts/verify.sh
Deps: 3
Owns: src/lib/scheduler/**, src/lib/integrations/index.ts, src/lib/planner/index.ts, src/instrumentation.ts, tests/core/scheduler.test.ts
Status: done (batch 3, branch: worktree-agent-a3b40945d3fd7a28e, commit 6eecf78, red 816a917, lock checked by supervisor; stale running rows >30 min become error)

### 8. App shell, placeholder pages, run-now API
Goal: the Northlane sidebar dashboard: left sidebar (brand mark, nav to Calendar, To-do, Goals, Accounts, Assistant, Memory, Settings, user menu with sign-out), top bar with page title (34px/700); responsive (sidebar collapses to a sheet/drawer under 768px). Placeholder pages; Settings has a white pill "Run now" button and a recent-runs list; `/api/runs` for run-now and recent runs.
Files: src/app/(app)/layout.tsx, src/components/shell/**, src/app/(app)/{todo,goals,accounts,assistant,memory}/page.tsx (placeholders; goals shows the four tabs), src/app/(app)/settings/**, src/app/api/runs/**, tests/core/runs-api.test.ts
Accept:
- AC-8.1 Given a signed-in user, when POST /api/runs is called same-origin, then `runForUser(user, 'manual')` runs and the response is 202/200 with the run id; without a session, then 401; with a foreign Origin, then 403.
- AC-8.2 Given GET /api/runs signed in, then it returns only that user's most recent runs (max 20), newest first.
- AC-8.3 Given a signed-in user on any app page, then the sidebar shows all seven sections and marks the current one (aria-current="page").
- AC-8.4 Given a 375px-wide viewport, then the page has no horizontal scroll and the nav opens from a menu button.
- AC-8.5 Given the Settings page, then it links to Settings › Security (built in step 6) and shows the user's settings from `user_settings` (timezone, read-only display for now).
Tests: tests/core/runs-api.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/core/runs-api.test.ts && scripts/verify.sh
Deps: 2, 5, 7
Owns: src/app/(app)/layout.tsx, src/components/shell/**, src/app/(app)/todo/page.tsx, src/app/(app)/goals/page.tsx, src/app/(app)/accounts/page.tsx, src/app/(app)/assistant/page.tsx, src/app/(app)/memory/page.tsx, src/app/(app)/settings/page.tsx, src/app/api/runs/**, tests/core/runs-api.test.ts
Status: done (batch 4, branch: worktree-agent-a87f6105ab11a3ff9, commit 3326641; AC-8.4 browser check in Finish)

### 9. Calendar views (Weekly / Monthly / Yearly, plus day)
Goal: /calendar with Northlane Weekly/Monthly/Yearly segmented tabs. Weekly: time grid of events and planned sessions. Monthly: month grid with the current week as a highlighted accent band and today ringed, items as dots/chips. Yearly: 12 mini months. Clicking a day opens the day view. A row of blurred stat cards on top (e.g. events this week, planned hours, sessions done). Mobile-friendly.
Files: src/app/(app)/calendar/**, src/components/calendar/**, tests/core/calendar.test.ts
Accept:
- AC-9.1 Given events and planned_sessions for a user in a week, when the layout helper builds the week grid (ET), then each item lands on the right day column with top/height from its start/end, overlapping items get side-by-side lanes, and all-day items go in the all-day row.
- AC-9.2 Given `?view=month&date=2026-12-17`, then the month grid starts on Monday, shows leading/trailing days muted, and marks the week containing the date as the band.
- AC-9.3 Given `?view=day&date=2026-11-12`, then only that day's items are shown; prev/next move by one day (week: one week; month: one month; year: one year).
- AC-9.4 Given another user's events in the DB, then they never appear.
- AC-9.5 Given an empty range, then the view renders with an empty-state hint and no error.
Tests: tests/core/calendar.test.ts
TDD: required
Verifier: standard
Verify: npx vitest run tests/core/calendar.test.ts && scripts/verify.sh
Deps: 2, 5
Owns: src/app/(app)/calendar/**, src/components/calendar/**, tests/core/calendar.test.ts
Status: done (batch 4, branch: worktree-agent-a16c8f6a1c225aa80, commit 3f935b4)

### 10. Docker, compose, env example, architecture doc
Goal: `docker compose up` serves the app with the DB on a volume; `.env.example` lists every variable; `docs/architecture.md` documents the contracts and the design system so sync, planner and goals can build in parallel.
Files: Dockerfile, .dockerignore, docker-compose.yml, .env.example, docs/architecture.md
Accept:
- AC-10.1 Given `docker compose build` then `docker compose up -d` with a throwaway env (dummy values), then GET http://localhost:3000/login returns 200 and the DB file exists in the mounted volume with migrations applied.
- AC-10.2 Given `.env.example`, then it lists DATABASE_PATH, APP_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY, ALLOWED_EMAILS (empty placeholder), ANTHROPIC_API_KEY (optional) with placeholder values only and a note how to generate the keys.
- AC-10.3 Given docs/architecture.md, then it documents: tables and who writes them, migration naming, `runSync`/`runPlanner` contracts and where the stubs live, `writePlannedSessions` (sync → planner), the auth helpers including 2FA state and trusted devices, user_settings, the crypto helper, the scheduler and agent_runs, the Northlane tokens and which shell/calendar/ui components to reuse, and that planner adds the Claude CLI to the Dockerfile.
Tests: none (manual docker check)
TDD: exempt (deploy config and docs)
Verifier: independent
Verify: docker compose build && scripts/verify.sh
Deps: 6, 8, 9
Owns: Dockerfile, .dockerignore, docker-compose.yml, .env.example, docs/architecture.md
Status: done (batch 5, branch: worktree-agent-adce4ed211bf5cee5, commit 771bb80, VERDICT PASS; docker needs sudo on this host; ./data bind mount needs chown 1000:1000)

## Handoff
- State (2026-11-12 06:20Z): steps 1–10 done and merged on sup-core (HEAD 098221b, verify 193/193, build ok). Draft PR https://github.com/milosanokklis-debug/personal-planner/pull/6 (Closes #2).
- Next: Finish. (1) Fresh orchestrator: reviewer + simplicity-reviewer over main..HEAD, fix blockers; update docs/architecture.md for todos.explainer/link_url/priority (0–3, http(s)-only CHECK); browser pass with Playwright at 1440x900 and 390x844 over login, 2fa, calendar (week/month/year/day), todo, goals, accounts, assistant, memory, settings, settings/security using a seeded 2FA-verified session in a throwaway DB (no auth bypass in code); commit screenshots under docs/screenshots/core/; remove leftover agent-* worktrees and their worktree-agent-* branches with `git branch -d`. (2) kit-code:verifier over main..HEAD. (3) report verdict, merge origin/main, push, put screenshot links in the PR body, `gh pr ready`, automerge check, CI watch, merge.
- Pickup: `/kit-core:supervise core`

## Batches
- Batch 1: step 1
- Batch 2: steps 2, 3, 4 (parallel, worktrees)
- Batch 3: steps 5, 7 (parallel, worktrees)
- Batch 4: steps 6, 8, 9 (parallel, worktrees)
- Batch 5: step 10

## Decisions
- 2026-11-12 scripts/verify.sh has no `--only`/`--list`; DONE-WHEN uses the targeted `npx vitest run <file>` plus the full verify.sh.
- 2026-11-12 Files outside the brief's Owns that core adds: seam stubs src/lib/integrations/index.ts and src/lib/planner/index.ts, placeholder pages in other parts' folders, src/components/ui/**, src/lib/utils.ts, components.json, src/app/page.tsx, globals.css, login page, instrumentation, middleware, tests/core. Reason: the brief asks for stubs and empty pages; controller A1/A3 approved.
- 2026-11-12 Planned blocks table is `planned_sessions` and login sessions are `auth_sessions`, so "sessions" is never ambiguous.
- 2026-11-12 All deps installed in step 1 so parallel steps never both edit package.json.
- inbox 05:10: A1 shadcn/ui on Tailwind v4 themed with Northlane tokens → new step 2. A2 deny by default, ALLOWED_EMAILS empty in .env.example. A3 yes. A4 mock Google in tests.
- inbox 05:15: DECISION mandatory TOTP 2FA + recovery codes, no SMS; DECISION trusted device cookie 30 days, list/revoke in Settings; DECISION per-user server-side data → new step 6 (2FA), old steps 6–9 renumbered 7–10; schema gains user_settings, totp_credentials, recovery_codes, trusted_devices and auth_sessions.mfa_verified_at; step 1 was already running and does not touch auth.
- 2026-11-12 The trusted-device cookie's HMAC key is derived by HKDF from TOKEN_ENCRYPTION_KEY, so no extra env var. Cookie token is also stored hashed so revocation works.
- 2026-11-12 Step 6 is the only step after step 1 that may edit package.json (adds `qrcode`); its batch-mates (8, 9) never touch it.
- 2026-11-12 Step 3 needs-decision: AC-3.5's test inserts invalid kinds ('fact', 'k'), so memories.kind and agent_runs.kind lost their CHECKs. Decision: the schema is unreleased, so core-0001-init.sql itself gets the CHECKs (no follow-up migration). After the batch 2 merge, a fresh orchestrator runs a new red phase (fix AC-3.5 data to valid kinds and add CHECK tests for memories.kind and agent_runs.kind), then green. Step 3's independent verifier runs after that.
- 2026-11-12 Step 3 leftovers assigned: migrations dir must resolve in the standalone build (step 10 copies src/lib/db/migrations into the image and sets the path); migrate on startup belongs in src/instrumentation.ts (step 7).
- 2026-11-12 Next 16 uses src/proxy.ts (not middleware.ts). Step 5 leftovers assigned to step 6 (owns proxy + lib/auth): 2FA gate in requireUser and proxy; refresh the session cookie maxAge in the proxy so expiry slides; test for the ?error=oauth_failed path. Step 5's red tests were tightened in a second test-only commit (003cb52) before green; accepted.
- 2026-11-12 Step 8 done (branch worktree-agent-a87f6105ab11a3ff9, commit 3326641, red 536807c, lock checked). Accepted: red failed on missing modules rather than assertions (files did not exist); extra test file tests/core/shell.test.tsx. Open: AC-8.4 (375px, menu button) not browser-checked → Finish runs a browser check with a seeded, 2FA-verified session. Low: --blur-stat token namespace in globals.css; POST /api/runs waits for the whole run.
- 2026-11-12 Step 9 done (branch worktree-agent-a16c8f6a1c225aa80, commit 3f935b4, red f913f3d, lock checked). Rule fixed for sync: all-day events are stored with start = `YYYY-MM-DDT00:00:00Z` of the local date and end exclusive; step 10 documents it in docs/architecture.md. Dates are clamped to 1970–2100. Tabs became nav links (they change the URL).
- 2026-11-12 Step 6 reported done (branch worktree-agent-acf9a6c1c3229c5c5, commit 9063803, red 7d0cf7d); it changed tests/core/auth.test.ts AC-5.5 to set mfa_verified_at (accepted: the gate changes that contract). Follow-up for Finish: regenerating recovery codes requires a fresh TOTP code.
- 2026-11-12 Step 6 VERDICT PASS. Batch 4 merged (b6676b6, 6f2cdfe, d995dd6): verify.sh 176/176 pass, but `npm run build` failed (non-static proxy matcher) and warned about whole-project tracing. Merge fix-up orchestrator dispatched (FIX-1 regenerate recovery codes needs fresh TOTP, FIX-2 enroll lockout re-read, FIX-3 proxy cookie flags test, plus build fixes). Lesson: per-step checks did not include `npm run build`; step 10 and Finish must run it. Usage at batch 4 end: 5h 25%, weekly 42%.
- 2026-11-12 Finish: review + browser pass at 3493fb4 (199 tests, build ok, 26 screenshots in docs/screenshots/core, AC-8.4 checked at 390x844). Re-review of the Finish fixes: GATE no-blockers. Follow-ups left for a later PR (not blockers): getSession() skips the allowlist re-check so a de-listed user can still reach /2fa pages (app data stays gated); proxy re-issues a stale cookie after its row is gone; day view stat label says "this week"; no OAuth nonce; no unique index on users.email; manual runs unthrottled. 20 merged worktree-agent-* branches remain (agents may not delete them) — owner can delete with `git branch -d`.
- inbox 06:05: DECISION nullable todo columns explainer, link_url, priority → batch 5 schema fix-up (edit core-0001 directly; link_url limited to http(s) by CHECK; explainer ≤ 500 chars; priority matches goals.priority). Finish updates docs/architecture.md for these columns (step 10 started before this decision).
- 2026-11-12 FIX-4..6 done (branch worktree-agent-ae08c4885d0c3d1ad, commit ffe2854, red 36199af). Tests not byte-locked: supervisor reviewed the diff — a type-only annotation in fixups2 and FIX-1 now expecting 400 for a missing code (the new spec); accepted.
- 2026-11-12 Batch 5 runs 3 in parallel: step 10, FIX-4..6 (regenerate codes UI + matcher drift test), TODO-1..4 (todo columns).
- inbox 05:40: DECISION desktop website is the main focus; check each page at desktop and phone width (390x844) with Playwright/chrome-devtools; attach desktop and phone screenshots to the PR. → Finish adds a browser pass (seeded 2FA-verified dev session, `npm run dev`) over login, 2fa, calendar (week/month/year/day), todo, goals, accounts, assistant, memory, settings, settings/security at 1440x900 and 390x844; screenshots committed under docs/screenshots/core/ and linked in the PR body. Covers AC-8.4.
- inbox 05:10: DECISION website only → PWA manifest dropped (old AC-6.3 removed). DECISION Northlane UI (Kombai ref) → tokens measured from the live page into Decided; shell is a sidebar dashboard; calendar gets Weekly/Monthly/Yearly tabs, week band, blurred stat cards.
