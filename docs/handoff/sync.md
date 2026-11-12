# sync — Google (Gmail + Calendar) and Canvas integrations

## Idea (owner's words, condensed)
Each poll (6am/12pm/6pm EST, per user) pulls all Gmail details for every linked account, all linked Google calendars
(including Google Workspace work accounts) and Canvas accounts, to build an up-to-date calendar of everything.

## This part
Implement core's `runSync(user)` contract:
- Google: link multiple accounts per user via OAuth (offline access, refresh tokens encrypted with core's helper). Scopes gmail.readonly, calendar.readonly, calendar.events. Calendar: list all calendars, user picks which to include, incremental sync (syncToken), upsert events. Create/maintain a dedicated "Planner" calendar and expose `writePlannedSessions(user, sessions)` for the planner part. Gmail: incremental fetch (historyId), store sender/subject/date/snippet and extract candidate deadlines/events (heuristics; the planner agent refines). Read-only, never send.
- Fallback: add a calendar by secret ICS URL (for Workspace accounts where admins block OAuth).
- Canvas: user enters base URL + personal access token; pull courses, assignments with due dates, planner items, calendar events; ICS feed fallback.
- Accounts page UI: link/unlink, status, last sync, errors (e.g. revoked token → "reconnect").
- Rate limits/backoff, idempotent upserts, tests with recorded fixtures (no live calls in CI).
- Docs: `docs/setup-google.md` (create Cloud project, enable APIs, OAuth client, set app to "In production" so refresh tokens don't expire in 7 days) and `docs/setup-canvas.md`.

## Done means
With test credentials, linking two Google accounts and a Canvas token populates events/assignments/email items; reruns are
idempotent; Planner calendar writes work; verify.sh green.

Owns: src/lib/integrations/**, src/app/api/integrations/**, src/app/(app)/accounts/**, migrations prefixed sync-*, docs/setup-google.md, docs/setup-canvas.md
After: core
Mode: pr
Tier: opus — OAuth, incremental sync and multi-account token handling need judgment
