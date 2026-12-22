@AGENTS.md

# personal-planner

Next.js (App Router) website with SQLite. One Node process runs the web server, the API routes and the scheduler.
Design: `docs/architecture.md`. The hub pages: `docs/ops-web.md`.

## Commands
- Install: `npm ci`
- One test: `npx vitest run tests/core/claude-md.test.ts`
- Full checks: `bash scripts/verify.sh` (lint, typecheck and every test)
- Local run: `npm run dev`. Browser tests: `npm run e2e`.

## Layout
- `src/app/`: pages and API routes. `src/components/`: UI.
- `src/lib/`: one folder per area; `src/lib/db/` opens the database and holds the migrations.
- `src/proxy.ts`: the Access gate and page sign-in redirects. `tests/`: Vitest, `tests/e2e/`: Playwright.

## Invariants
- API routes check auth themselves: the proxy does not check the session for them.
- Every query on user data filters by `user_id`.
- Applied migrations in `src/lib/db/migrations/` are not edited; a schema change is a new file.
- `@ops-hub/client` is a vendored tarball in `vendor/` (update steps: `docs/ops-web.md`).

## Hub docs
How the hub works: `opsctl docs guide`.
Commands and flags: `opsctl docs opsctl`. Hub API: `opsctl docs api`.
