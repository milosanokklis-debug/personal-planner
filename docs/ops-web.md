# ops-web: the planner as the system's website

The planner now shows hub tasks, creates and tracks coding jobs, answers the controller's questions, registers
devices and places work blocks on the Planner Google calendar. This page records how the planner is built (so the
extension keeps it), the settings ops-web needs, and where sign-in stands.

## How the planner is built (unchanged by ops-web)

- **Stack.** Next.js 16 App Router (`output: "standalone"`), React 19, TypeScript, Tailwind 4 and shadcn-style
  components on `radix-ui`. One Node process serves pages and API routes and runs the 6/12/18 ET cron
  (`src/instrumentation.ts`). Details: `docs/architecture.md`.
- **Host.** A Docker container on the host zeepo, built from the `Dockerfile` and started with `docker compose`
  from `/home/agent/code/new_ai_setup/projects/personal-planner`. Since ops-web it is local only (owner's decision,
  2026-11-25): compose publishes port 3000 on `127.0.0.1` only, so the site is `http://localhost:3000` on the host.
  It is not reachable over Tailscale (`100.103.173.60:3000` worked before) and has no public hostname. `APP_URL` in
  `.env` must be `http://localhost:3000`, or Google login and the Origin check fail.
- **Storage.** One SQLite file (`better-sqlite3`, WAL) at `/data/planner.db` inside the named volume
  `personal-planner_planner-data`. Migrations in `src/lib/db/migrations/` run at container start. Per-user settings
  live in `user_settings.prefs` (JSON).
- **Sign-in.** Google OAuth (arctic, scopes `openid email profile`) for users listed in `ALLOWED_EMAILS`, then
  an httpOnly `session` cookie (30-day sliding expiry). The login redirect is `APP_URL` + `/api/auth/google/callback`.
  Every state-changing API route checks that `Origin` equals `APP_URL`'s origin (`src/lib/auth/origin.ts`).
- **Google data access.** Accounts are linked separately (`/api/integrations/google/callback`) with
  `gmail.readonly`, `calendar.readonly` and `calendar.events`. Tokens are stored encrypted (`TOKEN_ENCRYPTION_KEY`).
  Those scopes cannot create calendars, so the owner made the "Planner" calendar by hand (`docs/setup-google.md`
  section 11).
- **Model use.** The planner's own assistant and plan runs spawn the Claude Code CLI. The ops-web pages and the
  "Plan my week" scheduler use no model at all.

## Settings ops-web needs

The owner puts these in the planner's `.env` (the compose `env_file`). Agents never read or write that file.

| Variable | Value |
|---|---|
| `OPS_HUB_URL` | `https://hub.milovonklis.cc` |
| `OPS_HUB_ACCESS_CLIENT_ID` | Client id of the Cloudflare Access service token `ops-hub-smoke` |
| `OPS_HUB_ACCESS_CLIENT_SECRET` | Its client secret |

They are the same names as in `~/.config/ops-hub/access.env`. Without them the ops pages say the hub is not
configured, and the calendar keeps working.

The site's backend calls the hub's `/v1` routes with `@ops-hub/client`, sending the token as
`CF-Access-Client-Id` and `CF-Access-Client-Secret`. The browser never calls the hub.

`@ops-hub/client` 0.1.1 is vendored as `vendor/ops-hub-client-0.1.1.tgz`. The release is on a private repo, so CI
and the Docker build cannot download it. To update it:

```bash
gh release download client-v<version> -R milosanokklis-debug/ops-hub -p 'ops-hub-client-*.tgz' -D vendor --clobber
npm install ./vendor/ops-hub-client-<version>.tgz
```
