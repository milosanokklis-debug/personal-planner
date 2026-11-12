# core — app skeleton, data model, accounts, scheduler

## Idea (owner's words, condensed)
A self-hosted personal planner that builds an up-to-date calendar of everything the user is doing. It polls 3x a day
(6am, 12pm, 6pm EST) per user, pulling all linked Gmail accounts, Google calendars, Canvas accounts and work
calendars/goals. Users enter personal goals (gym, homework, time needed for tasks); it finds time in the calendar for
them, schedules things, and gives a to-do list per session with easy streaks and a cute icon. A scheduled Sonnet agent
plans at each poll with a memory of user decisions and boundaries. Sections for goals, necessities, jobs, etc.

## This part
The foundation the other parts build on:
- Next.js (App Router, TypeScript) + SQLite (pick a lightweight ORM/driver; prefer few deps), Dockerfile + `docker-compose.yml`, `.env.example` (no real secrets), PWA manifest.
- Multi-user auth: sign in with Google (OAuth) as the app login; session handling.
- Full DB schema for all parts: users, linked_accounts (provider, encrypted tokens), calendars, events (source + external id, dedupe), email_items, goals (kind: personal/necessity/job/work/homework/gym…, duration, frequency, constraints), tasks/todos, sessions (planned blocks), streaks, memories (decisions/boundaries), agent_runs. Token encryption helper (key from env).
- Scheduler: in-process cron at 06:00/12:00/18:00 America/New_York that, per user, calls `runSync(user)` then `runPlanner(user)` — define these as interfaces/stubs that later parts implement; plus a manual "run now" endpoint. Record each run in agent_runs.
- App shell: nav + empty pages for Calendar, To-do, Goals (with tabs Goals / Necessities / Jobs / Work), Accounts, Assistant, Memory, Settings. A week/day calendar view rendering events + planned sessions from the DB.
- Tests and `scripts/verify.sh` wired to lint, typecheck and tests.

## Done means
`docker compose up` serves the app; Google login works against a test OAuth client; schema migrates; scheduler fires at the
right ET times (unit-tested with fake clock); stubs for sync/planner exist with clear contracts documented in
`docs/architecture.md` so sync, planner and goals parts can build in parallel. verify.sh green.

Owns: package.json, lockfile, config files at repo root, Dockerfile, docker-compose.yml, .env.example, src/app/layout*, src/app/(app)/calendar/**, src/app/(app)/settings/**, src/app/api/auth/**, src/app/api/runs/**, src/lib/db/**, src/lib/auth/**, src/lib/scheduler/**, src/lib/crypto/**, src/components/shell/**, src/components/calendar/**, docs/architecture.md
After: none
Mode: pr
Tier: opus — sets the architecture and contracts every other part depends on

## Decisions so far
- See Basic Memory: personal-planner/repos/personal-planner/decisions/planner-architecture-and-integrations
- Later parts add schema only as new migration files prefixed with their slug; core's schema should already cover them.
- Never commit secrets; the owner's API key lives only in the server's .env.
