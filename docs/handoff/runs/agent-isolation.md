# Run: agent-isolation — hermetic backend `claude -p` spawns

Brief: docs/handoff/agent-isolation.md (canonical: issue #21). Branch: sup-agent-isolation. Mode: pr. Base: origin/main at 97fa912.
Note: the brief only existed on branch claude/gracious-hamilton-634c88 (commit f8c6293); the orchestrator copies it into this branch (`git show f8c6293:docs/handoff/agent-isolation.md`).

## Decided
- `--bare` is NOT usable: its help says OAuth/keychain are never read (API key only), but the app logs in with the owner's subscription. Use instead, on every spawn: `--setting-sources ""`-equivalent (check that an empty value is accepted; else `local`-only is not enough, so find the value that loads nothing), `--disable-slash-commands`, `--strict-mcp-config` plus `--mcp-config '{"mcpServers":{}}'`, and consider `--safe-mode` (help: disables CLAUDE.md, skills, plugins, hooks, MCP, commands, agents; auth/model/built-in tools work). The coder must verify with the real CLI 2.1.322 whether `--safe-mode` still lets the app's own `--agents` explainer work; if not, drop `--safe-mode` for the planner spawn and rely on the other flags. Cite the help text in the PR.
- One shared isolation helper in src/lib/agent/cli/index.ts used by both `runClaude` and `runClaudeChat` (no duplicated flag lists): `isolationArgs()` and a rewritten `childEnv`.
- Child env is an allowlist: PATH, LANG, TMPDIR, plus FAKE_CLAUDE_* for non-default bins (tests). Drop HOME from the parent; set HOME to an app-owned dir `<config dir>/home` (created, mode 0700). Set CLAUDE_CONFIG_DIR to `PLANNER_CLAUDE_CONFIG_DIR`, default `/data/claude` when running in Docker (existing Dockerfile ENV CLAUDE_CONFIG_DIR=/data/claude stays but the Dockerfile adds `ENV PLANNER_CLAUDE_CONFIG_DIR=/data/claude`), else `<dirname(DATABASE_PATH or ./data/planner.db)>/claude`, resolved absolute. Never inherit parent CLAUDE_CONFIG_DIR, CLAUDE_CODE_*, CLAUDE_PROJECT_DIR, ANTHROPIC_*, or kit vars (AGENT_KIT*, KIT_*). Keep the existing rule that ANTHROPIC_API_KEY/AUTH_TOKEN are dropped.
- cwd stays a fresh `mkdtemp` under os.tmpdir(); add a check that it is not inside any directory containing `.git`/`.claude`/CLAUDE.md going upward (os.tmpdir() is outside the repo; test asserts it).
- Login: docs say `docker compose exec -it app env CLAUDE_CONFIG_DIR=/data/claude HOME=/data/claude/home claude auth login` (the child's HOME/config must match what the spawn uses) and `claude auth status` the same way. Verify the exact `claude auth` subcommands with `claude auth --help`.

## Limits
- Owns: src/lib/agent/cli/**, tests/**/agent*cli*, tests/**/cli*, tests/planner/agent-cli*.test.ts, docs/agent.md, Dockerfile (env only), docker-compose.yml (env only), .env.example (names only), scripts/ for the optional live check (a new `scripts/agent-isolation-check.mjs` only).
- Do not touch auth, calendar, to-do or assistant files; parts auth-simplify and ui-calendar-todo run in parallel. Existing tests (tests/planner/agent-cli.test.ts, assistant-cli*.test.ts) stay green; do not edit tests/fixtures/planner/fake-claude.mjs unless it breaks (then only minimally).
- No new deps, no secrets, no real model calls in tests, no force-push, no push to main, no skipped gates.

## Steps
### 1. Hermetic spawn helper, tests, docs — status: done (2d6a71a)
Goal: every backend `claude` spawn is hermetic, proven by tests; login path and live check documented.
Files: src/lib/agent/cli/index.ts, tests/planner/agent-cli-isolation.test.ts, docs/agent.md, Dockerfile, docker-compose.yml, .env.example, scripts/agent-isolation-check.mjs.
Accept:
- AC-1.1 Given the parent env has CLAUDE_CONFIG_DIR=/x, HOME=/home/u, CLAUDE_PROJECT_DIR, CLAUDE_CODE_FOO, AGENT_KIT_X, ANTHROPIC_API_KEY, when either runner spawns (fake bin records argv/env/cwd), then the child env has CLAUDE_CONFIG_DIR equal to the app dir (not /x), HOME equal to the app-owned home (not /home/u), and none of the other listed vars.
- AC-1.2 Given PLANNER_CLAUDE_CONFIG_DIR is set, then it is used; unset with DATABASE_PATH=/tmp/d/p.db, then `/tmp/d/claude`; unset with no DATABASE_PATH, then `<cwd>/data/claude` absolute.
- AC-1.3 Both runner spawns (planner and chat) include `--disable-slash-commands`, `--strict-mcp-config`, an empty `--mcp-config`, and the setting-sources/safe-mode isolation chosen above; the planner keeps `--agents` with only the app's explainer and `--tools Task`; chat keeps `--tools ""`.
- AC-1.4 The spawn cwd is a fresh temp dir outside the repo root, with no `.claude`, `CLAUDE.md` or `AGENTS.md` inside or in any ancestor up to the filesystem root (assert via walking up).
- AC-1.5 A guard test lists the required isolation flags and fails if either runner's args drop one.
- AC-1.6 docs/agent.md documents the isolation flags (with the cited help text), the dedicated config dir, `PLANNER_CLAUDE_CONFIG_DIR`, the login/status commands, and the optional live check script; `.env.example` names PLANNER_CLAUDE_CONFIG_DIR; Dockerfile/compose set it; tests/planner/docker.test.ts passes.
- AC-1.7 scripts/agent-isolation-check.mjs spawns the real runner with a "list tools, agents, CLAUDE.md instructions you see" prompt and prints the reply; not run in CI or verify.sh.
Must-NOT: no inherited parent CLAUDE_CONFIG_DIR/HOME; no `--bare` (breaks subscription login); no user text in argv.
Tests: tests/planner/agent-cli-isolation.test.ts
TDD: required
Verifier: independent
Verify: npm run typecheck && npx vitest run tests/planner/agent-cli tests/planner/assistant tests/planner/docker && scripts/verify.sh --only syntax
Deps: none
Owns: src/lib/agent/cli/**, tests/planner/agent-cli-isolation.test.ts, docs/agent.md, Dockerfile, docker-compose.yml, .env.example, scripts/agent-isolation-check.mjs
Status: done (2d6a71a)

## Decisions log
- 2026-11-12: single step: one spawn function plus tests and docs; splitting would only add handoffs. Tier sonnet.
- 2026-11-12: no get_usage tool in this session; continuing.
