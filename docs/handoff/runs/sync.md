# Run: sync — Google (Gmail + Calendar), Canvas, ICS and academic calendar integrations

Brief: docs/handoff/sync.md (canonical: issue #3). Branch: sup-sync. Mode: pr. Base: main at cefad51 (core merged, PR #6).
Draft PR: https://github.com/milosanokklis-debug/personal-planner/pull/9
Pre-flight: Basic Memory ok; agent spawn probe ok (coder, reviewer); origin + gh auth ok.

## Decided (applies to every step)
- Contracts from docs/architecture.md hold: `runSync(user, ctx)` in src/lib/integrations/index.ts (keep export name; use `ctx.db`; never throw for expected failures; only the user's rows). Times ISO UTC; all-day = local date at T00:00:00.000Z, end exclusive. Every user-owned query filters by `user_id`.
- No new dependencies. Google and Canvas APIs are called with global `fetch` against their REST endpoints (no googleapis). OAuth uses `arctic` (already installed; `Google` provider) with PKCE + state cookie, plus `access_type=offline` and `prompt=consent` on the URL so a refresh token is always issued. ICS is parsed by our own small parser (src/lib/integrations/ics.ts).
- Linking OAuth reuses `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` with its own redirect `${APP_URL}/api/integrations/google/callback` (owner adds it in Cloud console; documented in docs/setup-google.md). Scopes: openid email `https://www.googleapis.com/auth/gmail.readonly` `https://www.googleapis.com/auth/calendar.readonly` `https://www.googleapis.com/auth/calendar.events`. `linked_accounts.external_id` = Google `sub`; `account_email` = its email. Read-only Gmail: never call send/modify endpoints.
- Secrets at rest: access/refresh tokens, Canvas tokens and every ICS URL (secret) go through `encrypt` from src/lib/crypto; decrypt only at the call site; never logged, never returned to the browser (APIs return a masked host only).
- Outbound fetch safety (SSRF): user-entered URLs (ICS, Canvas base URL, academic page) must be `https:` (`webcal://` is rewritten to `https://`); hostnames that resolve to loopback, private, link-local or unique-local addresses are refused; 10 s timeout; 5 MB body cap; at most 3 redirects, each re-checked.
- Rate limits: one helper retries 429 and 5xx with exponential backoff + jitter, honouring `Retry-After`, max 3 retries; 401 → token refresh once; `invalid_grant` on refresh → account `status='reauth'` with `last_error`, shown as "Reconnect".
- Storage model (migration `sync-0001-sync.sql`, new file only):
  - `events` gains `kind TEXT NOT NULL DEFAULT 'event'` (`event` | `assignment` | `academic`). Deep links stay in `events.raw` JSON (inbox 06:36): Google items keep `raw.htmlLink`, Canvas items keep `raw.html_url` (feed items: the item URL from the feed, stored as `raw.html_url`). `source` is `google`, `ics`, `canvas`, `academic`; `external_id` is namespaced so it stays unique per user (e.g. `<linkedAccountId>:<calendarExternalId>:<eventId>`).
  - Assignments (Canvas) are events with `kind='assignment'`, `start` = due, `end` = due (zero length) unless the step finds core's calendar layout breaks, then `end` = due + 15 min (log it).
  - `email_items` gains `link_url TEXT` (that table has no `raw` column); `extracted` holds JSON `[{kind:"deadline"|"event", title, date, confidence}]`.
  - New `academic_periods(id, user_id, kind CHECK term|break|holiday|finals, title, "start", "end", ...)` (columns named by inbox 06:36; dates use the all-day contract, `end` exclusive). Sync adds only what idempotent upserts need: `linked_account_id` NULL (FK cascade), `source`, `external_id`, `created_at`, `updated_at`, UNIQUE(user_id, source, external_id). Each period is also mirrored as an all-day event (`source='academic'`, `kind='academic'`) so core's calendar shows it without UI changes.
  - No change log and no `changesSince` (inbox 06:36: the planner diffs its own snapshot). Upserts only write (and bump `updated_at`) when content changed, so a rerun with the same data leaves rows and `updated_at` unchanged (idempotent).
  - Removed or excluded items are DELETEd from `events` (core's `loadCalendarItems` has no filter).
  - Per-account state lives in `linked_accounts.meta` JSON: Gmail `historyId`, Canvas base URL / mode, encrypted ICS URL, `plannerCalendarId`. Which Google account hosts the "Planner" calendar: `user_settings.prefs.sync.plannerAccountId`, default the first linked Google account.
- Google Calendar: `calendarList` → `calendars` rows (`included` default 1; the Planner calendar is stored with `included=0` and never imported). Full sync window: now−30 d … now+365 d, `singleEvents=true`; then `nextSyncToken` incremental; 410 GONE → clear token and full resync; `status='cancelled'` → remove. Unticking a calendar deletes its events. `raw` keeps `htmlLink`.
- Gmail: first sync `messages.list q=newer_than:30d`, max 500; then `history.list startHistoryId` (messageAdded); 404 on history → reset to a full 30-day fetch. Per message `format=metadata` (From, Subject, Date) + snippet. `link_url` = `https://mail.google.com/mail/?authuser=<email>#all/<messageId>`. Deadline/event extraction is heuristic (keywords due/deadline/by/exam/quiz/interview/meeting/RSVP + date parsing relative to the received date); the planner agent refines.
- Canvas (inbox 05:06): the pasted Calendar Feed (ICS) URL is the primary source; base URL + personal access token (REST: courses, assignments with due dates, planner items, calendar events; `Link` header pagination) is optional. Assignment `raw.html_url` = `html_url` (REST) or the item URL in the feed.
- Academic calendar (inbox 06:06): user adds an ICS URL or a page URL; page URL → fetch HTML, strip tags, heuristic date-range lines classified by keywords (term/semester begins|ends, break, recess, holiday, no classes, finals/exam week); manual period entry is the fallback. Stored in `academic_periods`.
- `writePlannedSessions(user, sessions, opts?)` exported from src/lib/integrations/index.ts. `sessions`: `planned_sessions` rows (`id,title,start,end,status,external_event_id`). Creates/updates events in the "Planner" calendar (created if missing, found by stored id or by summary "Planner"), sets `extendedProperties.private.plannerSessionId`, writes `planned_sessions.external_event_id`; status `skipped` → delete the Google event and clear the id; Planner-calendar events in the passed sessions' time span whose session id no longer exists are deleted. Returns `{ status: "ok"|"skipped"|"error", created, updated, deleted, error? }`; never throws for expected failures; `skipped` when the user has no Google account.
- API routes under src/app/api/integrations/** use the architecture pattern: `originOk(req)` (403) on every state change, then `requireApiUser()`; never trust a client user id; never return secrets.
- UI: website only, Northlane tokens and core components (src/components/ui/**, shell/page-header); no hard-coded hex. Desktop first; check 1440x900 and 390x844 with Playwright; commit screenshots under docs/screenshots/sync/ (inbox 05:49, 05:52).
- Tests: vitest under `tests/sync/**`, recorded JSON/ICS fixtures under `tests/sync/fixtures/**`, `fetch` stubbed (`vi.stubGlobal`), `:memory:` DB with `migrate()`. No live network in tests or CI.
- scripts/verify.sh has no `--only`/`--list` (it always runs lint, typecheck, test). Step checks therefore name the step's vitest files plus `npm run typecheck && npm run lint`, and `npm run build` for steps touching routes or pages (core lesson). Full `scripts/verify.sh` runs at each batch merge and Finish.

## Limits (from the brief)
- Owns: src/lib/integrations/**, src/app/api/integrations/**, src/app/(app)/accounts/**, migrations prefixed sync-* (src/lib/db/migrations/sync-*.sql), docs/setup-google.md, docs/setup-canvas.md. Plus (supervisor decision, same as core's test folder) tests/sync/**, and (inbox 05:52) docs/screenshots/sync/**. Plus this run file.
- Never edit core-owned files (src/lib/db/index.ts, core-0001-init.sql, src/components/**, src/lib/auth/**, src/lib/scheduler/**, docs/architecture.md, package.json, package-lock.json, .env.example, Dockerfile).
- No new dependencies.
- Gmail read-only: never send, modify or delete mail.
- No live calls to Google or Canvas in tests or CI; recorded fixtures only.
- Never commit secrets; never read `.env*`, `*.pem`, `*.key`.
- No force-push, no push to main, no skipped gates.

## Must-NOTs (for verifiers)
- No token, Canvas token or ICS URL stored unencrypted, logged, or returned by an API.
- No query on a user-owned table without a `user_id` filter.
- No state-changing route without `originOk` + `requireApiUser`.
- No Gmail write scope or endpoint.
- No change outside Owns.

## Steps

### 1. Sync schema and idempotent store
Goal: the sync-0001 migration and a store module that upserts events, emails and academic periods idempotently and deletes removed items.
Files: src/lib/db/migrations/sync-0001-sync.sql, src/lib/integrations/store.ts, tests/sync/store.test.ts
Accept:
- AC-1.1 Given a migrated `:memory:` DB, then `events.kind` (default 'event'), `email_items.link_url` and table `academic_periods` (kind CHECK term|break|holiday|finals, title, "start", "end", plus source/external_id unique per user) exist, and core's tests still pass.
- AC-1.2 Given an event upserted via the store (`raw` JSON kept, e.g. `htmlLink`), when the same event is upserted again with identical content, then one row remains and `updated_at` is unchanged; with a changed title, the row is updated and `updated_at` moves. The store reports per call whether it inserted, updated or left the row unchanged.
- AC-1.3 Given a stored event, when the store removes it by (user, source, external_id), then the row is gone; `removeMissing(db, userId, source, externalIdPrefix, keepIds)` deletes only that user's rows under the prefix not in keepIds; removing a missing item is a no-op.
- AC-1.4 Given emails and academic periods upserted the same way, then the same idempotency rules hold; an academic period also appears as an all-day `events` row with `source='academic'`, `kind='academic'`, end exclusive, and removing the period removes that row.
- AC-1.5 Given rows for two users with the same external ids, then no store function reads or changes the other user's rows.
Tests: tests/sync/store.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/store.test.ts tests/core/db.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/db/migrations/sync-0001-sync.sql, src/lib/integrations/store.ts, tests/sync/store.test.ts
Status: done (batch 1, branch: worktree-agent-a053ed34dd9ca6623, red 3551cb6, green e456732, VERDICT PASS; low: upsertEmailItem trusts linkedAccountId ownership — callers must pass the user's own account; period test uses bare dates — later steps write contract format)

### 2. Safe HTTP helper and ICS parser
Goal: one fetch helper with SSRF guard, timeout, size cap, retry/backoff; and an ICS parser that turns a feed into normalized events in a time window.
Files: src/lib/integrations/http.ts, src/lib/integrations/ics.ts, tests/sync/http.test.ts, tests/sync/ics.test.ts, tests/sync/fixtures/ics/*.ics
Accept:
- AC-2.1 Given a 429 with `Retry-After: 1` then a 200, then the helper returns the 200 after one retry, waiting per Retry-After (fake timers); 5xx retries at most 3 times then returns/throws a typed error; 4xx (not 429) is not retried.
- AC-2.2 Given a user URL `webcal://host/x.ics`, then it is fetched as `https://host/x.ics`; `http://`, `file:` and hosts resolving to 127.0.0.1, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7 are refused before any request (DNS lookup injectable); a redirect to a private host is refused.
- AC-2.3 Given ICS fixtures (Google secret feed, Canvas feed), then the parser unfolds lines, unescapes text, handles UTC, TZID (via Intl, e.g. America/New_York across DST) and floating times, all-day `VALUE=DATE` (start date T00:00:00.000Z, end exclusive; missing DTEND = +1 day), URL, LOCATION, DESCRIPTION.
- AC-2.4 Given RRULE events, then FREQ DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY (incl. weekly multi-day) expand inside the window, EXDATE removes instances, RECURRENCE-ID overrides replace instances, each instance gets a stable external id `<UID>:<instance start>`; unsupported rules yield only the first instance and do not throw.
- AC-2.5 Given a malformed or empty feed, then the parser returns no events and does not throw.
Tests: tests/sync/http.test.ts, tests/sync/ics.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/http.test.ts tests/sync/ics.test.ts && npm run typecheck && npm run lint
Deps: none
Owns: src/lib/integrations/http.ts, src/lib/integrations/ics.ts, tests/sync/http.test.ts, tests/sync/ics.test.ts, tests/sync/fixtures/ics/**
Status: done (batch 1, branch: worktree-agent-ae1f3203a6eaa5295, red 5830699, commit 561e0ec, VERDICT PASS; minor untested branches: date-only EXDATE, cancelled RECURRENCE-ID)

### 3. Setup docs for Google and Canvas
Goal: owner-facing setup guides.
Files: docs/setup-google.md, docs/setup-canvas.md
Accept:
- AC-3.1 docs/setup-google.md covers: create/choose the Cloud project; enable Gmail API and Google Calendar API; OAuth consent screen (External, the scopes in Decided); set publishing status "In production" so refresh tokens do not expire after 7 days, and the "unverified app" warning users click through; web OAuth client with BOTH redirect URIs (`/api/auth/google/callback` and `/api/integrations/google/callback`) for each APP_URL; env vars GOOGLE_CLIENT_ID/SECRET; linking several accounts incl. Workspace; what to do when a Workspace admin blocks the app (secret iCal address fallback: where to find it in Google Calendar settings); revoking access.
- AC-3.2 docs/setup-canvas.md covers: finding the Calendar Feed URL in Canvas (Calendar → Calendar Feed) and pasting it (primary); optional personal access token (Account → Settings → New Access Token, base URL like https://school.instructure.com), what each pulls, token expiry and revoking; the academic calendar (ICS or page URL, manual fallback).
- AC-3.3 No real secrets, emails or school names from the owner; placeholders only.
Tests: none
TDD: exempt (docs)
Verifier: standard
Verify: test -s docs/setup-google.md && test -s docs/setup-canvas.md
Deps: none
Owns: docs/setup-google.md, docs/setup-canvas.md
Status: done (batch 1, branch: worktree-agent-aae955e3c2491ed53, commit 0fae45a, not merged yet; recheck labels/route names at Finish)

### 4. Google account linking and token management
Goal: link any number of Google accounts per user with offline access, store tokens encrypted, refresh them, and unlink.
Files: src/lib/integrations/google/oauth.ts, src/lib/integrations/google/tokens.ts, src/lib/integrations/accounts.ts, src/app/api/integrations/google/route.ts, src/app/api/integrations/google/callback/route.ts, tests/sync/google-oauth.test.ts, tests/sync/fixtures/google/oauth/**
Accept:
- AC-4.1 Given a signed-in (2FA-verified) user, when GET /api/integrations/google runs, then it redirects to Google with the four scopes, `access_type=offline`, `prompt=consent`, PKCE and a state cookie; unauthenticated → 401/redirect to login.
- AC-4.2 Given the callback with valid state and code (token endpoint and userinfo stubbed), then a `linked_accounts` row (provider google, external_id = sub, account_email) is upserted for the CURRENT user only, tokens stored via `encrypt` (no plaintext in the DB), status active, and the user is redirected to /accounts; bad or missing state → no row, redirect with an error flag.
- AC-4.3 Given two different Google identities linked by the same user, then two rows exist; relinking the same identity updates tokens in place and sets status active; a missing refresh token on relink keeps the stored one.
- AC-4.4 Given an expired access token, when `getAccessToken(db, account)` runs, then it refreshes, stores the new encrypted token and expiry; a refresh answered `invalid_grant` marks the account `status='reauth'` with `last_error` and returns a typed failure (no throw).
- AC-4.5 Given unlink of an account (`unlinkAccount(db, userId, accountId)` in accounts.ts), then the token revoke endpoint is called best-effort for Google, and the row (by cascade its calendars and emails) plus its imported events and academic periods are deleted; another user's account id is refused.
Tests: tests/sync/google-oauth.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/google-oauth.test.ts && npm run typecheck && npm run lint && npm run build
Deps: 1, 2
Owns: src/lib/integrations/google/oauth.ts, src/lib/integrations/google/tokens.ts, src/lib/integrations/accounts.ts, src/app/api/integrations/google/**, tests/sync/google-oauth.test.ts, tests/sync/fixtures/google/oauth/**
Status: done (batch 2, sup-sync; red b8318b8/2a2ea13/3229320, head fc1b5c5; VERDICT PASS on re-run; verify.sh 297 tests pass)

### 5. Google Calendar sync and the Planner calendar
Goal: import the chosen calendars of each Google account incrementally, and write planned sessions to a dedicated "Planner" calendar.
Files: src/lib/integrations/google/calendar.ts, src/lib/integrations/google/planner-calendar.ts, tests/sync/google-calendar.test.ts, tests/sync/planner-calendar.test.ts, tests/sync/fixtures/google/calendar/**
Accept:
- AC-5.1 Given a calendarList fixture, then `calendars` rows are upserted per account (new ones included=1, the Planner calendar included=0, user picks kept on rerun), and calendars gone from the list are deleted with their events.
- AC-5.2 Given a first sync (no token), then events in the window are fetched with paging (`pageToken`) and `singleEvents=true`, upserted through the store (namespaced external ids, `raw.htmlLink` kept, all-day per contract) and `nextSyncToken` saved; a second run sends `syncToken` and applies only the delta (cancelled → removed).
- AC-5.3 Given a 410 on incremental sync, then the token is cleared and a full resync runs in the same call; given an excluded calendar, then nothing is fetched for it and its events are removed.
- AC-5.4 Given the same fixtures run twice, then events count and every `updated_at` are unchanged.
- AC-5.5 Given planned sessions, when `writePlannedSessions(user, sessions, {db})` runs, then the Planner calendar is found or created once (id saved), new sessions are inserted (with `extendedProperties.private.plannerSessionId`) and their `external_event_id` saved, changed sessions patched, `skipped` sessions deleted (id cleared), orphan Planner events in the span deleted; the result counts match; with no Google account it returns `skipped`; API failures return `status:'error'` without throwing.
Tests: tests/sync/google-calendar.test.ts, tests/sync/planner-calendar.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/google-calendar.test.ts tests/sync/planner-calendar.test.ts && npm run typecheck && npm run lint
Deps: 4
Owns: src/lib/integrations/google/calendar.ts, src/lib/integrations/google/planner-calendar.ts, tests/sync/google-calendar.test.ts, tests/sync/planner-calendar.test.ts, tests/sync/fixtures/google/calendar/**
Status: done (batch 3, branch: worktree-agent-ae652007a1a38a320, red cec95ce, commit fda848f, VERDICT PASS incl. test-diff check; minor: per-calendar error count not returned, API helper duplicated in calendar.ts/planner-calendar.ts)

### 6. Gmail sync and deadline extraction
Goal: incremental read-only Gmail import per Google account with candidate deadlines/events extracted.
Files: src/lib/integrations/google/gmail.ts, src/lib/integrations/extract.ts, tests/sync/gmail.test.ts, tests/sync/extract.test.ts, tests/sync/fixtures/google/gmail/**
Accept:
- AC-6.1 Given no stored historyId, then messages from `newer_than:30d` (max 500, paged) are fetched with `format=metadata` (From, Subject, Date) and stored via the store with sender, subject, received_at (ISO UTC), snippet, `link_url`, `extracted`, and the history id saved in meta.
- AC-6.2 Given a stored historyId, then `history.list` (historyTypes=messageAdded, paged) is used and only new messages are fetched; a 404 resets to the 30-day full fetch; a rerun with no new history leaves rows and `updated_at` unchanged.
- AC-6.3 Only GET requests to gmail.googleapis.com read endpoints are made (asserted on the fetch stub).
- AC-6.4 Given texts like "Essay due Friday 11:59pm", "Deadline: March 5", "Interview on 3/12 at 2pm", "Quiz next Tuesday", "Newsletter" (relative to a received date), then `extractCandidates` returns deadline/event candidates with ISO dates for the first four and none for the last.
Tests: tests/sync/gmail.test.ts, tests/sync/extract.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/gmail.test.ts tests/sync/extract.test.ts && npm run typecheck && npm run lint
Deps: 4
Owns: src/lib/integrations/google/gmail.ts, src/lib/integrations/extract.ts, tests/sync/gmail.test.ts, tests/sync/extract.test.ts, tests/sync/fixtures/google/gmail/**
Status: done (batch 3, branch: worktree-agent-af75d6742a6d89d91, red bfa72c0/68de48f, commit fb8b260, VERDICT PASS on re-run; syncGmail throws GmailSyncError{failed} on partial failure — step 8 maps it to last_error; a permanent 403 per message would stall historyId — step 8/finish)

### 7. Canvas, ICS calendars and the academic calendar
Goal: sources that are not Google OAuth: Canvas (feed primary, REST optional), any secret ICS calendar, and the college academic calendar.
Files: src/lib/integrations/canvas.ts, src/lib/integrations/ics-source.ts, src/lib/integrations/academic.ts, tests/sync/canvas.test.ts, tests/sync/ics-source.test.ts, tests/sync/academic.test.ts, tests/sync/fixtures/canvas/**, tests/sync/fixtures/academic/**
Accept:
- AC-7.1 Given a Canvas account with a feed URL (encrypted in meta), then feed events are stored: assignment-like entries (Canvas `assignment` UIDs or URLs) as `kind='assignment'` with `raw.html_url`, others as events; rerun is idempotent; items gone from the feed are removed.
- AC-7.2 Given a Canvas account with base URL + token (encrypted), then REST courses, assignments (with due_at, html_url), planner items and calendar events are fetched following `Link: rel="next"` pagination, stored without duplicating the same assignment seen in the feed (same external key), and a 401 marks the account `reauth`.
- AC-7.3 Given an ICS account (secret Google/Workspace address or any feed), then its events in the window are synced through the parser and store under `source='ics'`, with removals; a fetch refusal or HTTP error sets `last_error` and does not throw.
- AC-7.4 Given an academic ICS fixture and an academic HTML page fixture, then periods (term, break, holiday, finals) are stored in `academic_periods` with kinds and mirrored as all-day events; manual periods (`addManualPeriod`) are stored with `source='manual'` and survive a resync.
- AC-7.5 Given helpers to add sources (`addCanvasAccount`, `addIcsAccount`, `addAcademicSource`), then URLs are validated with the step-2 rules before saving and secrets are stored only encrypted.
Tests: tests/sync/canvas.test.ts, tests/sync/ics-source.test.ts, tests/sync/academic.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/canvas.test.ts tests/sync/ics-source.test.ts tests/sync/academic.test.ts && npm run typecheck && npm run lint
Deps: 1, 2
Owns: src/lib/integrations/canvas.ts, src/lib/integrations/ics-source.ts, src/lib/integrations/academic.ts, tests/sync/canvas.test.ts, tests/sync/ics-source.test.ts, tests/sync/academic.test.ts, tests/sync/fixtures/canvas/**, tests/sync/fixtures/academic/**
Status: done (batch 3, branch: worktree-agent-a7d3828bc69cf888b, red 6d41014/bf8c00a/73922e7/6d443b5/a1057c4, commit a855bb1, VERDICT PASS on 3rd run after controller-approved retry; http.ts gained assertPublicUrl + fetchJsonPages)

### 8. runSync orchestration and public exports
Goal: replace the runSync stub: run every active source of the user, record per-account status, and export runSync and writePlannedSessions from src/lib/integrations/index.ts.
Files: src/lib/integrations/index.ts, src/lib/integrations/run.ts, tests/sync/run-sync.test.ts
Accept:
- AC-8.1 Given a user with two Google accounts, one Canvas feed account, one ICS account and an academic source (all fetches stubbed with fixtures), when `runSync(user, ctx)` runs, then events, assignments, email items and academic periods are populated for that user only, each account's `last_sync_at` is set, and the result is `ok` with per-account counts in `summary`.
- AC-8.2 Given the same fixtures, when `runSync` runs again, then row counts and `updated_at` values are unchanged (idempotent).
- AC-8.3 Given one account failing (revoked token / HTTP error), then the others still sync, that account gets `status`/`last_error`, and the result is `error` with `summary.error` and per-account detail; `runSync` never throws; accounts with `status='reauth'` are skipped until reconnected; a user with no accounts returns `skipped`.
- AC-8.4 `runSync`, `writePlannedSessions` and their types are exported from src/lib/integrations/index.ts; core's scheduler tests still pass.
Tests: tests/sync/run-sync.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync tests/core/scheduler.test.ts && npm run typecheck && npm run lint && npm run build
Deps: 5, 6, 7
Owns: src/lib/integrations/index.ts, src/lib/integrations/run.ts, tests/sync/run-sync.test.ts, src/lib/integrations/google/gmail.ts (permanent-failure cap, supervisor decision), tests/sync/gmail-stuck.test.ts
Status: done (batch 4, branch: worktree-agent-af70b11c42d8e1b83, red e35fc2e/58efb76, commit 55930d9, VERDICT PASS on re-run; also changed google/tokens.ts; minor: 403 refetched once to read reason)

### 9. Accounts and sources API
Goal: JSON API the Accounts page uses: list accounts and calendars without secrets, add Canvas/ICS/academic sources, toggle calendars, choose the Planner host account, add manual academic periods, unlink.
Files: src/app/api/integrations/accounts/route.ts, src/app/api/integrations/accounts/[id]/route.ts, src/app/api/integrations/calendars/[id]/route.ts, src/app/api/integrations/canvas/route.ts, src/app/api/integrations/ics/route.ts, src/app/api/integrations/academic/route.ts, tests/sync/api.test.ts
Accept:
- AC-9.1 GET /api/integrations/accounts returns the current user's accounts (provider, email/label, masked host, status, last_sync_at, last_error, calendars with included flags, planner host flag) and no token, URL secret or encrypted blob (asserted by scanning the JSON).
- AC-9.2 Every POST/PATCH/DELETE returns 403 without a valid Origin and 401 without a 2FA-verified user; ids belonging to another user give 404.
- AC-9.3 POST canvas/ics/academic validate input (https URL via step-2 rules, base URL + token both or neither) and return 400 with a reason on bad input; PATCH calendar `included` toggles and removes events of an unticked calendar; PATCH account sets the Planner host; DELETE unlinks via `unlinkAccount`.
- AC-9.4 POST academic with manual periods `{kind,title,start,end}` validates dates (start ≤ end) and stores them.
Tests: tests/sync/api.test.ts
TDD: required
Verifier: independent
Verify: npx vitest run tests/sync/api.test.ts && npm run typecheck && npm run lint && npm run build
Deps: 4, 7
Owns: src/app/api/integrations/accounts/**, src/app/api/integrations/calendars/**, src/app/api/integrations/canvas/**, src/app/api/integrations/ics/**, src/app/api/integrations/academic/**, tests/sync/api.test.ts
Status: done (batch 4, branch: worktree-agent-a42046ebfd5a4b1d4, red 4d37768/15045a4, commit fc5c4f5, VERDICT PASS on re-run; also changed planner-calendar.ts: plannerHostAccountId helper)

### 10. Accounts page UI
Goal: replace the Accounts placeholder with a Northlane-styled page to link/unlink accounts, see status and last sync, reconnect revoked ones, add Canvas/ICS/academic sources and pick calendars.
Files: src/app/(app)/accounts/**, tests/sync/accounts-page.test.tsx, docs/screenshots/sync/**
Accept:
- AC-10.1 The page (server component using `requireUser`, data loaded server-side) lists accounts grouped Google / Canvas / Calendar feeds / Academic, each with status badge (Active, Needs reconnect, Error), last sync in America/New_York, and last error text; empty state with "Connect Google" CTA (white pill) and "Add Canvas feed".
- AC-10.2 A `reauth` account shows a "Reconnect" action linking to /api/integrations/google; "Connect another Google account" is always offered.
- AC-10.3 Per Google account, calendars are listed with checkboxes that PATCH `included`; one radio/select picks the Planner calendar host.
- AC-10.4 Forms (dialog or sheet) add a Canvas feed URL (+ optional base URL/token), an ICS address, an academic calendar URL or manual period; errors from the API show inline; unlink asks for confirmation.
- AC-10.5 Accessible: labels on every input, keyboard reachable, visible focus; tokens only (no hex); no secrets rendered. Screenshots at 1440x900 and 390x844 committed under docs/screenshots/sync/, no horizontal scroll at 390.
Tests: tests/sync/accounts-page.test.tsx
TDD: exempt (UI; accounts-page.test.tsx is a render/interaction smoke test)
Verifier: independent
Verify: npx vitest run tests/sync/accounts-page.test.tsx && npm run typecheck && npm run lint && npm run build
Deps: 8, 9
Owns: src/app/(app)/accounts/**, tests/sync/accounts-page.test.tsx, docs/screenshots/sync/**
Status: done (batch 5, commit 44766dd, reviewer+simplicity+design-auditor ran, VERDICT PASS)

## Finish (in progress)
- Resumed after usage reset; step 10 verified.
- Full-branch review (01d06b4): reviewer 0 blockers, simplicity 0 blockers; follow-ups a,b,c,e,f done (typed errors, shared accounts loader, HttpError body, docs labels, test cleanup); d (tz helpers) skipped — they differ. verify.sh 472 tests + build pass.
- Merged origin/main (6ce1e52, planner part #10). Planner calls `writePlannedSessions(user, rows{id,title,start,end}, ctx)` and reads `res.errors`; sync had `(db, user, sessions)`. Decision: sync adopts the planner's call shape (the arch doc's `(user, sessions)` order), reads status/external_event_id from the DB, treats DB-skipped sessions as orphans; contract test added. Done at 4368cad (red 5cea0ac).
- After the main merge, 4 tests in tests/planner/run.test.ts fail: they insert academic_periods with only the 6 columns the controller specified, and sync-0001 makes source/external_id NOT NULL. Decision: edit sync-0001-sync.sql in place (never on main, so never applied anywhere shipped) to give source DEFAULT 'manual' and a random external_id default. Also fix: delete Google events of skipped sessions outside the span or when no rows are passed. Done at 4d05f4c (red 0700a34): verify.sh 682 tests incl. tests/planner + build pass; reviewers 0 blockers. Minor left: `deleted` counts already-gone events; duplicate in-loop skipped branch.
- Whole-branch verifier FAIL #1 (f153834): untick keeps sync_token (re-tick never restores events); Canvas REST bucket=future drops past-due assignments in window; "401 → refresh once" not implemented in calendar.ts; setup-canvas.md points academic ICS to the wrong form. Also seen: tests/planner/memory-page.test.tsx flaky once (planner-owned, identical to main; noted for the PR). Fixed at e804775 (red 13e1958): verify.sh 686 tests + build pass, reviewers 0 blockers. Whole-branch verifier re-run.
- Whole-branch verifier FAIL #2 (287d485) on the same rule: "401 → refresh once" applied only in calendar.ts; gmail.ts get() and planner-calendar.ts call() still lack it; no 401 tests for them. Stop condition → BLOCKED sent to controller. Proposed fix: move calendar.ts's 401-retry helper into a shared google module and use it in gmail.ts and planner-calendar.ts, with 401 tests for both.
- Controller approved the retry. Shared google/client.ts googleFetch (372978d, red 1f5519c) used by calendar, gmail, planner-calendar; plus Gmail 401 never counted toward the failure cap (4976c48, red 5955855). verify.sh 693 tests + build pass; reviewers 0 blockers. Whole-branch verifier run 3.
- Finish follow-ups: run.ts:70 reauth via regex → typed errors; accounts/data.ts duplicates GET loader; gmail.ts 403 refetch; extract.ts tz helpers duplicate ics.ts; docs/setup-google.md labels vs real page; DNS-rebinding note in PR body; banners/sheet/dialog not yet seen in a real browser.
- Branch sup-sync, draft PR https://github.com/milosanokklis-debug/personal-planner/pull/9. No open questions.
- Pickup: `/kit-core:supervise sync`

## Batches (plan)
- Batch 1: steps 1, 2, 3 (parallel, worktrees).
- Batch 2: step 4.
- Batch 3: steps 5, 6, 7 (parallel, worktrees).
- Batch 4: steps 8, 9 (parallel, worktrees).
- Batch 5: step 10.

## Decisions
- Pre-flight: no `mcp__ccd_session_mgmt__get_usage` tool in this session ("no get_usage"); continuing.
- tests/sync/** and fixtures added to Owns (same pattern as core's tests/core/**); docs/screenshots/sync/** per inbox 05:52.
- scripts/verify.sh has no `--only`; step checks use targeted vitest + typecheck + lint (+ build for routes/pages).
- No new deps: REST via fetch, arctic for OAuth, own ICS parser with a bounded RRULE subset.
- Removed/excluded items are hard-deleted from `events` because core's `loadCalendarItems` cannot filter tombstones.
- No questions for the controller: the brief, inbox and code settle the open points (Gmail window 30 d / 500, Planner host = first Google account unless picked, SSRF rules).
- inbox 05:05, 05:49, 05:52: UI rules applied in step 10.
- inbox 05:06: Canvas feed URL primary, token optional (step 7).
- inbox 06:01 + 06:36: deep links kept in `events.raw` (htmlLink / html_url); `email_items.link_url` added because that table has no raw column.
- inbox 06:06 changesSince: superseded by inbox 06:36 (dropped).
- inbox 06:06 academic calendar: step 7; table shape per inbox 06:36 plus source/external_id/linked_account_id for idempotent upserts.
- Step 1 OPEN (simplicity: drop 3-state result / linked_account_id, reuse core upsertEvent): keep as specified — callers need the result for counts, and core's upsertEvent always bumps updated_at (breaks idempotency check). Follow-ups for step 4: unlink deletes academic mirror events; callers pass only the user's own linked_account_id.
- Step 2 OPEN (DNS rebinding between check and fetch): accept for now (B) — sign-in is allowlisted and URLs are the user's own feeds; noted as a follow-up (pin the address with node:https `lookup`) in the PR body.
- Batch 1 merged into sup-sync (cd6791e, 7178940, 953de6b; verify.sh 277 tests + build pass). Worktrees removed; merged branches worktree-agent-{a053ed34dd9ca6623,ae1f3203a6eaa5295,aae955e3c2491ed53} left: kit hook blocks branch deletion for agents (owner can `git branch -d` them).
- Step 4 OPEN (red commit b8318b8 only added ALLOWED_EMAILS test setup after 3ff6bf7): accepted (A) — setup only, no assertion changed. Follow-up fix sent: require granted scopes (granular consent) and store rotated refresh tokens, new test file tests/sync/google-oauth-scopes.test.ts. Duplicated linkClient/safeEq vs src/lib/auth (core-owned) left as is.
- Step 4 verifier FAIL #1 (bdcd816): vacuous AC-4.3 relink test (fixture lacked required scopes) and two UPDATEs in tokens.ts without user_id. Decision: test is wrong → new red for AC-4.3 with a full-scope fixture; add user_id filters. Fresh orchestrator sent.
- Step 6 OPEN tz: keep America/New_York default now (B); step 8 passes user_settings.timezone if syncGmail accepts a tz option, else follow-up. extract.ts duplicates ics.ts tz helpers — dedupe at Finish if cheap.
- Step 5 TESTS-LOCKED: no — red cec95ce, tests edited in f7b722c/fda848f mixed with code (lint types, 3 added tests, dropped `privateExtendedProperty` param assertion because Google needs key=value; orphans filtered client-side). Decision: accept the change as a test correction rather than redo red, and make the independent verifier diff tests cec95ce..fda848f for weakened assertions. Deviation from the strict TDD rule, logged here.
- Step 6 verifier FAIL #1 (c8899f2): untested deleted-message 404 and non-404 paths; historyId advanced even when a message failed (lost mail); profile-first order untested. Fix sent: advance historyId only when all non-404 GETs succeed, report failed count; new tests/sync/gmail-errors.test.ts.
- Step 7 OPENs: SSRF check copied into ics-source.ts → A (export one check from http.ts, all sources use it; http.ts added to the fix's files, no batch-mate owns it). Zero-length assignments render with 0 height in core's layout.ts → B (end = due + 15 min, as planned), new red for that canvas assertion.
- Step 7 verifier FAIL #1 (e7db10d): timed academic events stored with time (breaks all-day contract); fetchJsonPages silent truncation at maxPages → removeMissing deletes unseen items; decrypt/JSON failure throws outside the guarded runner; redundant assertPublicUrl. Fix sent with new tests/sync/sources-errors.test.ts.
- Step 7 verifier FAIL #2 (267bbb0) on the same defect (3): canvas.ts:180 `secrets()` re-decrypts urlEnc/baseUrlEnc inside the catch, so a corrupt/rotated-key feed URL throws out of runAccountSync; ics-source.ts:67 same unguarded secrets() in catch; no test for feed-only Canvas with wrong key. Stop condition (second FAIL on same defect) → BLOCKED sent to controller. Proposed fix: decrypt once inside the guarded body, keep plaintext values in local scope for redaction, wrap redaction so it cannot throw; add tests for feed-only Canvas wrong key and corrupt urlEnc/baseUrlEnc.
- inbox 07:32: controller approved one more step 7 retry: decrypt once in the guarded body, decrypt failure → account status 'reauth' (reconnect), test bad token. Unblocked; fresh orchestrator sent (new tests/sync/sources-decrypt.test.ts).
- Batch 3 merged (3973e30, 47f3892, d1eea3d; verify.sh 396 tests + build pass); 11 worktrees removed; branches left (hook).
- Step 8 also owns gmail.ts to cap a permanently failing message (e.g. 403): record failed ids with a count in meta, skip an id after 3 failed runs so historyId can advance. runSync's per-account guard also covers the unguarded decrypts in google/tokens.ts and accounts.ts.
- Step 8 (39161b6, red e35fc2e): counts key shape accepted as is; syncGmail has no tz option, default kept. Build fails inside worktrees with symlinked node_modules (Turbopack); verifiers run `npm ci` first.
- Step 9 (adcf12e): reported TESTS-LOCKED no, but all test edits (7c00446, ceb8768, 4d37768) are test-only commits before green; `git diff --quiet 4d37768 HEAD -- tests` passes → treated as locked. OPENs: other user's period DELETE → 404 (A keep); stale plannerAccountId after unlink harmless (GET falls back).
- Step 8 verifier FAIL #1 (39161b6): transient-not-counted untested; Gmail rate-limit 403s treated as permanent; capped id restarts count when another message fails; tokens.ts decrypt failure → 'error' not 'reauth'. Fix sent (adds google/tokens.ts to step 8's files; new gmail-cap + run-sync-decrypt tests).
- Step 9 verifier FAIL #1 (adcf12e): Planner host stored under flat key "sync.plannerAccountId" vs nested prefs.sync.plannerAccountId read by planner-calendar.ts; default host differs; test asserted the flat key (test wrong → new red); mirror-event DELETE untested; raw BEGIN/COMMIT across awaits. Fix sent: shared plannerHostAccountId helper in planner-calendar.ts (added to step 9's files; disjoint from step 8 fix).
- Batch 4 merged (8106481, 7e2dd0d; verify.sh 464 tests + build pass). Finish follow-up: run.ts:70 decides reauth by regex on the message — use typed errors.
- src/components/ui has only avatar, button, card, dropdown-menu, input, label, sheet, tabs (no dialog/badge despite docs/architecture.md); step 10 builds any badge/confirm locally under src/app/(app)/accounts/ (core-owned ui/ not edited).
- verify.sh's `npm install` dirtied package-lock.json once; reverted (core-owned).
