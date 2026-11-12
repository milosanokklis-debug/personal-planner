# Architecture and part contracts

## 1. Stack and process model

- Next.js 16 (App Router, `output: "standalone"`, see `next.config.ts`), React 19, TypeScript, Tailwind 4,
  shadcn-style components on `radix-ui`.
- SQLite through `better-sqlite3` (`serverExternalPackages`), WAL mode, `foreign_keys = ON`
  (`src/lib/db/index.ts`). Migration `.sql` files are traced into the standalone build via
  `outputFileTracingIncludes` in `next.config.ts`.
- One Node process does everything: web server, API routes and the scheduler. There is no worker
  and no queue. `src/instrumentation.ts` (`register`, Node runtime only) runs `migrate(getDb())` and then
  `startScheduler()` unless `DISABLE_SCHEDULER=1`.
- Auth gate: `src/proxy.ts` redirects to `/login` when the `session` cookie is missing for
  `/calendar /todo /goals /accounts /assistant /memory /settings /2fa`, and slides the 30-day cookie.
  Its matcher only covers those pages plus `/api/auth/2fa/*`. Any other API route (for example
  `/api/runs`, `/api/integrations/*`) is NOT guarded by the proxy and must check auth itself.
- Login is Google OAuth (arctic) restricted to `ALLOWED_EMAILS`, then TOTP 2FA.

## 2. Database

`getDb()` opens `DATABASE_PATH` (default `./data/planner.db`). Ids are TEXT (use `randomUUID()`),
timestamps are ISO-8601 UTC strings (`strftime('%Y-%m-%dT%H:%M:%fZ','now')` defaults). Every user-owned table has
`user_id ... ON DELETE CASCADE`; every query must filter by `user_id`.

### Migrations

- Files live in `src/lib/db/migrations/`, applied in filename order by `migrate()`, each in one
  transaction, recorded in `_migrations`. Applied files are never re-run.
- Naming: `core-0001-init.sql` (core), then each part adds NEW files only: `sync-0001-*.sql`,
  `planner-0001-*.sql`, `goals-0001-*.sql`. Never edit `core-0001-init.sql` or any applied file; change
  schema with a new `ALTER TABLE`/`CREATE TABLE` file. Plain `.sort()` order means `core-*` < `goals-*` < `planner-*` < `sync-*`;
  do not make a new file depend on another part's new file.

### Tables (all from `core-0001-init.sql`)

| Table | Columns / purpose | Written by |
|---|---|---|
| `users` | `google_sub` (unique), `email`, `name`, `picture` | core (Google login callback) |
| `user_settings` | one row per user (`UNIQUE(user_id)`): `timezone` (default `America/New_York`), `prefs` JSON text. Created on first login (`INSERT OR IGNORE`) | core creates; settings UI and any part may update its own keys in `prefs` |
| `auth_sessions` | `token_hash` (sha256 of cookie token), `expires_at`, `mfa_verified_at`, `user_agent`, `last_seen_at` | core |
| `totp_credentials` | `secret_enc` (encrypted), `confirmed_at`, `last_used_step`, `failed_attempts`, `locked_until` | core |
| `recovery_codes` | `code_hash`, `used_at` | core |
| `trusted_devices` | `token_hash`, `label`, `user_agent`, `last_used_at`, `expires_at`, `revoked_at` | core |
| `linked_accounts` | external accounts: `provider` in `google`/`canvas`/`ics`, `external_id`, `account_email`, `scopes`, `access_token_enc`, `refresh_token_enc`, `expires_at`, `meta` JSON, `status`, `last_sync_at`, `last_error`; unique `(user_id, provider, external_id)` | sync |
| `calendars` | per linked account: `external_id`, `name`, `color`, `included` (user pick, default 1), `sync_token` (incremental sync) | sync |
| `events` | imported events: `source`, `external_id`, `calendar_id`, `title`, `"start"`, `"end"`, `all_day`, `location`, `description`, `raw`; unique `(user_id, source, external_id)` | sync (upsert via `upsertEvent` in `src/lib/db/index.ts`) |
| `email_items` | `message_id`, `thread_id`, `sender`, `subject`, `received_at`, `snippet`, `extracted` (JSON of candidate deadlines); unique `(linked_account_id, message_id)` | sync |
| `goals` | `kind` (`personal necessity job work homework gym other`), `title`, `notes`, `duration_min`, `frequency`, `preferred_times`, `constraints`, `deadline`, `priority`, `active` | goals (UI/CRUD); read by planner |
| `planned_sessions` | `goal_id`, `title`, `"start"`, `"end"`, `status` (`planned done skipped moved`), `locked`, `source` (`agent user deterministic`), `external_event_id` (the Planner-calendar event id, set by sync) | planner writes rows; goals/todo UI updates `status`/`locked`; sync sets `external_event_id` |
| `todos` | `session_id`, `goal_id`, `title`, `done_at`, `due`, `carried_from`, `explainer`, `link_url`, `priority`; see "todos columns" below | planner creates; goals/todo UI updates |
| `streaks` | per goal: `"current"`, `best`, `last_day`, `freeze_used_week` | goals |
| `memories` | `kind` (`decision boundary preference`), `content`, `pinned`, `source` (`user agent`), `status` (`active proposed rejected`) | user via memory UI; planner inserts `source='agent'`, `status='proposed'` |
| `agent_runs` | `kind` (`sync planner scheduled`), `"trigger"` (`cron manual`), `status` (`running ok error skipped`), `started_at`, `finished_at`, `error`, `summary` JSON | core scheduler only (`src/lib/scheduler/run.ts`) |

Indexes: `events(user_id,"start")`, `planned_sessions(user_id,"start")`, `agent_runs(user_id,started_at)`.
`"start"`, `"end"`, `"trigger"` and `"current"` are SQL keywords: quote them.
Row types: only `EventRow`/`EventInput` exist (`src/lib/db/types.ts`); other tables are untyped, parts define their own.

### `todos` columns

From `core-0001-init.sql`. The CHECK constraints are enforced by SQLite on every insert and update.

| Column | Definition | Rule |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | Use `randomUUID()`. |
| `user_id` | `TEXT NOT NULL`, FK `users` `ON DELETE CASCADE` | Every query filters by it. |
| `session_id` | `TEXT`, FK `planned_sessions(id)` `ON DELETE SET NULL` | Nullable. |
| `goal_id` | `TEXT`, FK `goals(id)` `ON DELETE SET NULL` | Nullable. |
| `title` | `TEXT NOT NULL` | No length CHECK in the schema. |
| `done_at` | `TEXT` | Nullable. |
| `due` | `TEXT` | Nullable. No format CHECK. |
| `carried_from` | `TEXT` | Nullable. No FK. |
| `explainer` | `TEXT` | NULL, or at most 500 characters (`length(explainer) <= 500`) and at most 2000 bytes (`length(CAST(explainer AS BLOB)) <= 2000`). This is the only capped text column. |
| `link_url` | `TEXT` | NULL, or a value that starts with `https://` or `http://` (`LIKE` prefix match, so the check is ASCII case-insensitive). The CHECK is a prefix test only; it does not parse the URL. |
| `priority` | `INTEGER` | NULL, or an integer (`typeof(priority) = 'integer'`) from 0 to 3. Non-integers such as `1.5` are rejected. |
| `created_at`, `updated_at` | `TEXT NOT NULL` | Default `strftime('%Y-%m-%dT%H:%M:%fZ','now')`. |

Limits are enforced by the database only. No todo API route exists yet (`src/app/api/` has only `auth` and `runs`), so
`title` has no length limit anywhere in the code.

### Time rules

- All stored times are ISO UTC strings (`...Z`). Display and day-bucketing use `America/New_York`
  (`todayET` and `formatTime` in `src/components/calendar/layout.ts`). `user_settings.timezone` holds the setting.
- All-day events (agreed contract, not enforced in code): `all_day = 1`, `start` = the local date at
  `T00:00:00.000Z` (for example `2026-03-05T00:00:00.000Z`), `end` is EXCLUSIVE (the next date at
  `T00:00:00.000Z`). Sync writes it this way; `loadCalendarItems` (`src/components/calendar/data.ts`) passes `all_day`
  through as `allDay`.

## 3. Sync and planner contracts

Defined in `src/lib/scheduler/contracts.ts`:

```ts
type SchedulerUser = { id: string; email: string };
type RunContext = { runId: string; trigger: "cron" | "manual"; now: Date; db: Db };
type SyncResult = { status: "ok" | "skipped" | "error"; summary?: Record<string, unknown> };
type PlannerResult = { status: "ok" | "skipped" | "error"; summary?: Record<string, unknown> };
type RunSync = (user: SchedulerUser, ctx: RunContext) => Promise<SyncResult>;
type RunPlanner = (user: SchedulerUser, ctx: RunContext) => Promise<PlannerResult>;
```

Rules: idempotent; do not throw for expected failures (return `status: "error"` with `summary.error`);
finish within a few minutes; never touch another user's rows. Use `ctx.db`, not a new connection.

Stubs to replace (keep the export names; both currently return `status: "skipped"`):

- sync replaces the body of `runSync` in `src/lib/integrations/index.ts`.
- planner replaces the body of `runPlanner` in `src/lib/planner/index.ts`.

`runForUser` imports them from those two paths; do not move them.

`writePlannedSessions(user, sessions)`: exported by sync (owns `src/lib/integrations/**`), called by planner
after it saves `planned_sessions`. It does not exist in code yet; this is the agreed contract from
`docs/handoff/sync.md` and `docs/handoff/planner.md`. It writes the sessions to the dedicated "Planner"
Google calendar and records the event ids in `planned_sessions.external_event_id`. Planner must call it
"if available" and treat failure as non-fatal (return `ok` with a warning in `summary`). Sync owns the final
signature; export it from `src/lib/integrations/index.ts`.

## 4. Scheduler and agent_runs

- `src/lib/scheduler/schedule.ts`: croner pattern `0 6,12,18 * * *`, timezone `America/New_York`
  (6am, 12pm, 6pm ET). `startScheduler()` is idempotent (`globalThis.__plannerScheduler`); `nextRuns(from, n)` for display.
- Each tick calls `runForAllUsers("cron")`, which runs `runForUser(user, "cron")` for every row in `users`, one at a time, each in its own try/catch.
- `runForUser` (`src/lib/scheduler/run.ts`) inserts one `agent_runs` row with `kind='scheduled'`, then runs
  `runSync` followed by `runPlanner`, always both, even if sync errored.
  - `running` rows older than 30 minutes are first marked `error` ("stale").
  - If the user already has a `running` row, the new row is written as `skipped` (`summary.reason = "already running"`) and nothing runs.
  - Final status: `error` if any step returned `error` or threw (messages joined in `error`); `skipped` if both steps skipped; otherwise `ok`.
    `summary` is `{ sync: SyncResult, planner: PlannerResult }`.
  - Parts do not write `agent_runs` themselves; `kind` values `sync`/`planner` are reserved in the schema.
- Manual run: `POST /api/runs` (`src/app/api/runs/route.ts`, button in `src/components/shell/run-now-button.tsx`) returns 202 with `{ runId }`;
  `GET /api/runs` lists the latest 20.
- `DISABLE_SCHEDULER=1` turns the timer off (tests, extra processes). Run exactly one server process per DB.

## 5. Auth helpers

All in `src/lib/auth/`:

- `session.ts`: `getSession()` (any signed-in session, including pre-2FA), `getCurrentUser(): Promise<AuthUser | null>`,
  `requireUser(): Promise<AuthUser>` (for pages/server components; redirects to `/2fa` or `/login`),
  `requireApiUser(): Promise<AuthUser | Response>` (for API routes; 401 JSON).
  `getCurrentUser`, `requireUser` and `requireApiUser` return null/redirect/401 until the session has `mfa_verified_at`, that is, until 2FA is done
  (or the browser holds a valid trusted-device cookie, which marks the session verified at login).
  Always use these, never read the cookie yourself. Never trust a client-sent user id.
- `origin.ts`: `originOk(req)` is the CSRF rule: `Origin` must equal `APP_URL`'s origin; if there is no `Origin`, `Sec-Fetch-Site` must be `same-origin`.
  EVERY API route that changes state (POST/PUT/PATCH/DELETE) must call `originOk` first and return 403 on failure. Also exports `json`, `readBody`
  and `guardPost` (Origin check plus any session; meant for the 2FA routes, not for app APIs because it accepts pre-2FA sessions).
  Pattern for app APIs: `if (!originOk(req)) return json({error:"forbidden"},403); const u = await requireApiUser(); if (u instanceof Response) return u;`
- Current exception: `src/app/api/runs/route.ts` POST does its own strict Origin check (`origin` must equal `appUrl().origin`, no `Sec-Fetch-Site` fallback)
  and calls `getCurrentUser()` (401 if missing). This is equivalent to the pattern above. New routes should use `originOk` + `requireApiUser`.
  The route also awaits `runForUser` before returning 202, so a manual run blocks the request until it finishes.
- `google.ts`: `appUrl()`, `appRedirect(path)`, `googleClient()` (login client, redirect `/api/auth/google/callback`), `isAllowedEmail`.
  Sync's account-linking OAuth needs its own callback route and extra scopes; do not reuse the login callback.
- `totp.ts`, `recovery.ts`, `trusted-devices.ts`: TOTP enrolment/verify, recovery codes, 30-day trusted-device cookie (HMAC-signed). Core-owned; call only the exported helpers.

Second-factor responses (`src/app/api/auth/2fa/_factor.ts`): `POST /api/auth/2fa/recovery-codes` regenerates recovery codes and needs a
6-digit TOTP code in `code`. The checks run in this order: origin/session (`guardPost`); no confirmed TOTP credential gives 401 `invalid_code`;
a locked credential gives 429 `locked`; a `code` that is missing or not 6 digits gives 400 `invalid_request` and does NOT count as a failed guess;
a wrong code gives 401 `invalid_code` and counts as a failure.

## 6. Tokens at rest

`src/lib/crypto/index.ts`: `encrypt(plain): string` and `decrypt(blob): string` (AES-256-GCM, format `v1:iv:tag:ciphertext`,
key from `TOKEN_ENCRYPTION_KEY`, base64 of 32 bytes: `openssl rand -base64 32`). `deriveKey(purpose)` gives a purpose-bound HKDF key for HMACs.
Every OAuth access/refresh token, Canvas token and secret ICS URL must go through `encrypt` before it is stored
(`linked_accounts.access_token_enc`, `refresh_token_enc`, or inside `meta` encrypted) and `decrypt` only at the call site. Never log them, never return them to the browser.
Missing or malformed key throws.

## 7. Per-user server-side data

Nothing user-owned lives only in the browser: no localStorage/cookies as the source of truth for goals, preferences, calendar
selections, filters or memory. Persist in SQLite keyed by `user_id`. Per-user preferences go in `user_settings.prefs` (JSON; read-modify-write only your own keys)
and the timezone in `user_settings.timezone`. Cookies are limited to auth.

## 8. UI: Northlane design

Dark only. Tokens are CSS variables in `src/app/globals.css`, exposed as Tailwind colors: `canvas`, `sidebar`, `surface`, `surface-2`, `border`,
`border-strong`, `text`, `muted`/`text-muted`, `subtle`/`text-subtle`, `accent`, `accent-strong`, `accent-band`, `success`, `danger`, `cta-bg`, `cta-fg`, `overlay`
(plus shadcn aliases `background`, `card`, `primary`, `destructive`, ...). Type scale `text-2xs ... text-title`, radii `rounded-sm ... rounded-2xl`, `rounded-pill`.
Do not hard-code hex colors; use the tokens.

Reuse, do not rebuild:

- `src/components/ui/`: `button`, `card`, `badge`, `input`, `label`, `dialog`, `sheet`, `dropdown-menu`, `tabs`, `tooltip`, `scroll-area`, `separator`, `avatar`.
- `src/components/shell/`: `page-header.tsx` (`PageHeader`, `EmptyState`, `ComingSoon`), `nav-items.ts` (`NAV_ITEMS`: calendar, to-do, goals, accounts, assistant, memory, settings),
  `sidebar-nav`, `mobile-nav`, `user-menu`, `brand`, `run-now-button`. Pages live under `src/app/(app)/*` whose layout provides the shell; page stubs there are replaced by their owning part.
- `src/components/calendar/`: `CalendarView` (day/week/month/year), `ItemChip`, `WeekGrid`, `MonthGrid`, `YearGrid`, helpers in `layout.ts` and `format.ts`.
  Data comes from `loadCalendarItems(db, userId, fromISO, toISO)` in `data.ts`, which merges `events` and `planned_sessions` into `CalItem` (`kind` `event` or `session`, `allDay`, `status`).
  Show synced and planned items by writing those tables, not by adding a second calendar UI.

## 9. Docker and the Claude CLI

- Dockerfile (written by the core part): multi-stage `node:22-bookworm-slim`, standalone output, non-root user, DB at `/data/planner.db` on a volume,
  port 3000, `HEALTHCHECK` on `/login`. Env vars: `DATABASE_PATH`, `APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`,
  `ALLOWED_EMAILS`, optional `ANTHROPIC_API_KEY`, optional `DISABLE_SCHEDULER`.
- The planner part adds the Claude Code CLI to the Dockerfile (the planner spawns `claude -p`), and documents `claude login` on the server
  (`docs/handoff/planner.md`). Other parts do not edit the Dockerfile without coordinating with planner.

## 10. Running it

Local:

```
npm install
cp .env.example .env        # set the vars above; APP_URL=http://localhost:3000
                            # DATABASE_PATH is commented out in .env.example; the default ./data/planner.db applies locally
npm run dev                 # http://localhost:3000, migrations run on boot
npm run lint && npm run typecheck && npm test      # tests are `vitest run`
scripts/verify.sh           # the green light before any push
```

Docker:

```
cp .env.example .env        # fill in values
docker compose up
```

The app is at `http://localhost:3000`; data persists on the volume mounted at `/data`.
For a bind mount (`./data:/data`) instead of the named volume, run `chown 1000:1000 data` on the host first:
the container user is `node` (uid 1000).

## 11. Golem Planner

How it runs, safety rules and set-up are in `docs/agent.md`.

- Tables (`planner-0001-init.sql`): `planner_state`, `assistant_messages`, `assistant_usage`. Memories use the core `memories` table.
- `user_settings.prefs.planner` keys: `boundaries` (planner boundaries), `assistantModel` (`haiku` or `sonnet`), `assistantFailures` (timestamps for the rate limit).
