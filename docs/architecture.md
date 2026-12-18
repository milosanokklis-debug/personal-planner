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
  `/calendar /todo /goals /accounts /assistant /memory /settings`, and slides the 30-day cookie.
  Its matcher only covers those pages. `/login`, `/privacy` and `/terms` are public. API routes are NOT guarded by the proxy,
  including `/api/auth/sessions`, `/api/runs` and `/api/integrations/*`; each one must check auth itself (`getSession` or `requireApiUser`, 401 JSON).
- Login is Google OAuth (arctic, scopes `openid email profile`) restricted to `ALLOWED_EMAILS`. There is no app 2FA (removed; use Google 2-Step Verification). See section 5.

## 2. Database

`getDb()` opens `DATABASE_PATH` (default `./data/planner.db`). Ids are TEXT (use `randomUUID()`),
timestamps are ISO-8601 UTC strings (`strftime('%Y-%m-%dT%H:%M:%fZ','now')` defaults). Every user-owned table has
`user_id ... ON DELETE CASCADE`; every query must filter by `user_id`.

### Migrations

- Files live in `src/lib/db/migrations/`, applied in filename order by `migrate()`, each in one
  transaction, recorded in `_migrations`. Applied files are never re-run.
- Naming: `core-0001-init.sql` (core), then each part adds NEW files only: `sync-0001-*.sql`,
  `planner-0001-*.sql`, `goals-0001-*.sql`, `auth-0001-*.sql`. Never edit `core-0001-init.sql` or any applied file; change
  schema with a new `ALTER TABLE`/`CREATE TABLE` file. `migrate()` sorts `auth-*` right after `core-*` (it maps `auth-` to `core-~`), so the order is `core-*` < `auth-*` < `goals-*` < `planner-*` < `sync-*`;
  do not make a new file depend on another part's new file.

### Tables (from `core-0001-init.sql`, plus later files)

`auth-0001-drop-2fa.sql` drops the old 2FA tables. Do not expect them in a fresh schema.

| Table | Columns / purpose | Written by |
|---|---|---|
| `users` | `google_sub` (unique), `email`, `name`, `picture` | core (Google login callback) |
| `user_settings` | one row per user (`UNIQUE(user_id)`): `timezone` (default `America/New_York`), `prefs` JSON text. Created on first login (`INSERT OR IGNORE`) | core creates; settings UI and any part may update its own keys in `prefs` |
| `auth_sessions` | `token_hash` (sha256 of cookie token), `expires_at`, `mfa_verified_at` (kept, unused), `user_agent`, `last_seen_at` | core |
| `linked_accounts` | external accounts: `provider` in `google`/`canvas`/`ics`, `external_id`, `account_email`, `scopes`, `access_token_enc`, `refresh_token_enc`, `expires_at`, `meta` JSON, `status`, `last_sync_at`, `last_error`; unique `(user_id, provider, external_id)` | sync |
| `calendars` | per linked account: `external_id`, `name`, `color`, `included` (user pick, default 1), `sync_token` (incremental sync) | sync |
| `events` | imported events: `source`, `external_id`, `calendar_id`, `title`, `"start"`, `"end"`, `all_day`, `location`, `description`, `raw`; unique `(user_id, source, external_id)` | sync (upsert via `upsertEvent` in `src/lib/db/index.ts`) |
| `email_items` | `message_id`, `thread_id`, `sender`, `subject`, `received_at`, `snippet`, `extracted` (JSON of candidate deadlines); unique `(linked_account_id, message_id)` | sync |
| `goals` | `kind` (`personal necessity job work homework gym other`), `title`, `notes`, `duration_min`, `frequency`, `preferred_times`, `constraints`, `deadline`, `priority`, `active` | goals (UI/CRUD); read by planner |
| `planned_sessions` | `goal_id`, `title`, `"start"`, `"end"`, `status` (`planned done skipped moved`), `locked`, `source` (`agent user deterministic`), `external_event_id` (the Planner-calendar event id, set by the planner calendar writer) | planner writes rows; goals/todo UI updates `status`/`locked`; `writePlannedSessions` (planner calendar writer) sets `external_event_id` |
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

`writePlannedSessions(user, sessions, ctx?: { db?, sweep?: { from, to } })` is in code. It is exported from
`src/lib/integrations/index.ts` and implemented in `src/lib/integrations/google/planner-calendar.ts`. The planner calls it
after it saves `planned_sessions` (`writeSessions` in `src/lib/planner/index.ts`) and when one session is edited
(`src/app/api/planner/sessions/[id]/route.ts`).

- It writes to the dedicated "Planner" Google calendar on the planner host account. It finds that calendar by name in
  calendarList and caches its id in the account's `meta.plannerCalendarId`. If no such calendar exists, it tries to create one.
  The granted scopes do not allow creating calendars. If that create call returns HTTP 403, it throws a clear
  "cannot be created with the granted scopes" error. Other create errors surface as `create calendar failed: HTTP <status>`.
  See `docs/setup-google.md` section 11.
- It sets `planned_sessions.external_event_id` for each row it writes.
- Push rule (`PUSH_SQL`): `category IS NULL OR category IN ('task','project') OR source = 'user'`.
  Routine and free rows are never pushed. Imported events are never pushed.
- Deletes:
  - A skipped row passed in deletes its event by `external_event_id`.
  - A stale pass then deletes the event of every skipped session for the user. It ignores the span.
  - Only the orphan pass uses `extendedProperties.private.plannerSessionId`. It deletes Planner events whose session is gone or skipped.
    It covers the span of the rows plus the sweep span. For plan runs the sweep span is the plan window.
    For single edits it is the session's old position.
- The edit route (`src/app/api/planner/sessions/[id]/route.ts`) also writes a skipped row that still has an `external_event_id`, so its Google event is deleted.
- Plan runs log one line per write result: `planner calendar write: <status> created=N updated=N deleted=N`,
  or `planner calendar write: error <message>`.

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
- `PLANNER_ENABLED` (default off; `1` or `true` turns it on, read per request in `src/lib/planner-flag.ts`). Off, the site is
  work mode only: the planner pages (`/calendar`, `/todo`, `/goals`, `/priorities`, `/questions`, `/documents`, `/assistant`,
  `/memory`, `/accounts`, `/settings`, `/onboarding`) and the old `/ops/{activity,approvals,chat,inbox,jobs,schedule,settings,tasks}`
  pages redirect to `/ops/work-mode`; the planner APIs (`/api/{planner,todos,goals,priorities,questions,documents,assistant,wizard,integrations,runs}`)
  answer 404 `{"error":"not_found"}` from `src/proxy.ts`; the timer above does not start and `runForAllUsers` does nothing; the planner
  nav items are gone. The ops ticker (`src/lib/ops/tick.ts`, including the proposals sweep) keeps running. Relinking a Google account
  (`/api/integrations/google`) needs `PLANNER_ENABLED=1` for the moment it takes. Nothing is deleted: set `PLANNER_ENABLED=1` and restart
  to bring the planner back as it was.

## 5. Auth helpers

Sign-in is Google OAuth only. There is no app 2FA (TOTP, recovery codes and trusted devices were removed). Turn on Google 2-Step Verification on every account instead.

Who gets in (callback in `src/app/api/auth/google/callback`):

1. A linked Google account whose sub belongs to an owner user. Allowed only while the owner's primary email is in `ALLOWED_EMAILS`. If the linked sub is another user's primary sub, sign-in fails closed.
2. Else a user whose `users.google_sub` matches. The email must be in `ALLOWED_EMAILS`.
3. Else a new user, if the email is in `ALLOWED_EMAILS`.
4. Never by email alone. If a sub is claimed by two users, sign-in fails closed.

Under Cloudflare Access (`ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`) the verified, allowed Access email is the sign-in and the cookie is ignored
(`accessUserId` in `src/lib/auth/session.ts`): the user with that email, else the one user with an active linked Google account of that
email whose own email is allowed; anything ambiguous signs in nobody. The Google callback then only makes a session for that same user
(or creates one only when the Google email is the Access email); otherwise it sends `/login?error=access_mismatch`, and `/login` names
the Access email when no account uses it, so there is no silent redirect loop.

Sessions: an httpOnly cookie `session`, 30-day sliding expiry, hard cap of 90 days. Routes (`src/app/api/auth/`):

- `GET /api/auth/google` and `GET /api/auth/google/callback`: login.
- `POST /api/auth/signout`: sign out.
- `GET /api/auth/sessions`: list the user's signed-in devices. Shown in Settings > Security.
- `POST /api/auth/sessions` (same-origin check, then 401 if signed out). Body `{id}` revokes one of the user's sessions: 400 if it is the current session, 404 if it is not the user's. Body `{allOthers:true}` revokes every session except the current one.

`/privacy` and `/terms` are public pages. They show `SUPPORT_EMAIL` (read per request).

All in `src/lib/auth/`:

- `session.ts`: `getSession()`, `getCurrentUser(): Promise<AuthUser | null>`,
  `requireUser(): Promise<AuthUser>` (for pages/server components; redirects to `/login`),
  `requireApiUser(): Promise<AuthUser | Response>` (for API routes; 401 JSON).
  Always use these, never read the cookie yourself. Never trust a client-sent user id.
- `origin.ts`: `originOk(req)` is the CSRF rule: `Origin` must equal `APP_URL`'s origin; if there is no `Origin`, `Sec-Fetch-Site` must be `same-origin`.
  EVERY API route that changes state (POST/PUT/PATCH/DELETE) must call `originOk` first and return 403 on failure. Also exports `json` and `readBody`.
  Pattern for app APIs: `if (!originOk(req)) return json({error:"forbidden"},403); const u = await requireApiUser(); if (u instanceof Response) return u;`
- Current exception: `src/app/api/runs/route.ts` POST does its own strict Origin check (`origin` must equal `appUrl().origin`, no `Sec-Fetch-Site` fallback)
  and calls `getCurrentUser()` (401 if missing). This is equivalent to the pattern above. New routes should use `originOk` + `requireApiUser`.
  The route also awaits `runForUser` before returning 202, so a manual run blocks the request until it finishes.
- `google.ts`: `appUrl()`, `appRedirect(path)`, `googleClient()` (login client, redirect `/api/auth/google/callback`), `isAllowedEmail`.
  Sync's account-linking OAuth needs its own callback route and extra scopes; do not reuse the login callback.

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
  port 3000, `HEALTHCHECK` on `/api/health` (200 `{"ok":true}`, outside the Access gate; `/login` is 403 there without an Access JWT).
  Env vars: `DATABASE_PATH`, `APP_URL` (production default `https://golem.example.com`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
  `TOKEN_ENCRYPTION_KEY`, `ALLOWED_EMAILS`; Cloudflare Access: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`; ops hub (docs/ops-web.md): `OPS_HUB_URL`,
  `OPS_HUB_ACCESS_CLIENT_ID`, `OPS_HUB_ACCESS_CLIENT_SECRET`, `REPLAN_SECRET`; concierge: `CONCIERGE_URL`, `CONCIERGE_ACCESS_CLIENT_ID`,
  `CONCIERGE_ACCESS_CLIENT_SECRET`; optional `LOCAL_USER_EMAIL`, `SUPPORT_EMAIL`, `ANTHROPIC_API_KEY`, `DISABLE_SCHEDULER`, `PLANNER_ENABLED` (default off, section 4),
  `GOOGLE_PICKER_API_KEY`, `GOOGLE_CLOUD_PROJECT_NUMBER`, `PLANNER_CLAUDE_BIN`, `PLANNER_CLAUDE_CONFIG_DIR`, `PLANNER_CLAUDE_HOME`,
  `PLANNER_CLAUDE_NO_PERSIST`, `PLANNER_INSTRUCTIONS_DIR`.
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

## 11. Planner

How it runs, safety rules and set-up are in `docs/agent.md`.

- Tables (`planner-0001-init.sql`): `planner_state`, `assistant_messages`, `assistant_usage`. Memories use the core `memories` table.
- `user_settings.prefs.planner` keys: `boundaries` (planner boundaries), `assistantModel` (`haiku` or `sonnet`), `assistantFailures` (timestamps for the rate limit).
