# Golem Planner agent and assistant

## What runs when

The scheduler runs at 06:00, 12:00 and 18:00 America/New_York (`0 6,12,18 * * *`).
A run for a user is skipped when nothing changed since the last run ("no changes").
The weekly build of next week is due from Sunday 18:00 and on Monday. It is not skipped.
If the Sunday build was missed, any later run in that week catches up: it builds the current week
from last week's recurring sessions, copying only sessions that start in the future, once.
"Run now" in the app starts a manual run.

## The Claude run

The planner spawns `claude -p --model sonnet` with the context as JSON on stdin.
It runs in a temp directory with `--tools Task` and `--strict-mcp-config`. It has no other tools.
A Haiku `explainer` subagent writes the short explainers for priority to-dos.
The default timeout is 240 seconds. Output is checked against a JSON schema and validated.
If Claude is missing, times out, exits with an error or returns an invalid plan, the planner
uses the deterministic plan instead and the run summary says `fallback`.

## Safety rules

- Sessions that are locked, made by the user, done, skipped or already in the past are never moved or dropped.
- Every added or moved session must fit a free slot. Free slots respect the boundaries and existing events.
- Work-anchor sessions are not moved.
- Study-type sessions are not placed in a break or holiday.
- Links on to-dos come from the event or email code the agent names. The app looks the link up. Agent-written URLs are not used.

## Memories

The agent can propose up to 5 memories per run (decision, boundary, preference). They are saved as proposals.
You accept or reject them. Moving or dropping a session records a decision memory.

## Isolation of the backend spawns

Every backend `claude -p` spawn (planner run and assistant chat) is hermetic: it must not pick up the
host's or the repo's Claude settings, skills, commands, MCP servers, hooks or CLAUDE.md. Both runners
share `isolationArgs()` and `childEnv()` in `src/lib/agent/cli/index.ts`.

Flags added to every spawn (checked against `claude --help`, CLI 2.1.322):

- `--setting-sources ""`: help says "Comma-separated list of setting sources to load (user, project, local)." An empty value is accepted (`claude --setting-sources "" --version` exits 0) and selects no source, so no user, project or local settings load. Managed/system-level settings (e.g. `/etc/claude-code`) are not covered by `--setting-sources ""`, and the empty value was only confirmed to be accepted (exit 0); run `scripts/agent-isolation-check.mjs` live to confirm it.
- `--disable-slash-commands`: "Disable all skills and commands".
- `--strict-mcp-config` with `--mcp-config '{"mcpServers":{}}'`: "Only use MCP servers from --mcp-config, ignoring all other MCP configurations", and the only config is empty.

Not used:

- `--bare`: its help says "Anthropic auth is strictly ANTHROPIC_API_KEY or apiKeyHelper via --settings (OAuth and keychain are never read)". The app logs in with the owner's subscription, so `--bare` would break it.
- `--safe-mode` ("Start with all customizations (CLAUDE.md, skills, installed plugins, hooks, MCP servers, custom commands and agents, ...) disabled"). It could not be checked offline whether it also disables the app's own `--agents` explainer, and no model calls are allowed here, so the conservative choice is to leave it out and rely on the flags above plus the env and cwd rules below. Re-check with `scripts/agent-isolation-check.mjs` before adding it.

Environment: the child gets only `PATH`, `LANG` and `TMPDIR` (plus `FAKE_CLAUDE_*` for a non-default binary in tests).
`HOME` is set to `<config dir>/home` (created, mode 0700) and `CLAUDE_CONFIG_DIR` to the config dir below. Nothing else is
inherited: not the parent's `CLAUDE_CONFIG_DIR`, `HOME`, `CLAUDE_CODE_*`, `CLAUDE_PROJECT_DIR`, `ANTHROPIC_*` (so API keys
are dropped and the login is used) or kit variables (`AGENT_KIT*`, `KIT_*`).

The working directory is a fresh `mkdtemp` under the OS temp dir, outside the repo, with no `.git`, `.claude`, `CLAUDE.md`
or `AGENTS.md` in it or above it. User text goes on stdin only, never in argv.

## Config dir

`PLANNER_CLAUDE_CONFIG_DIR` sets the dedicated Claude config dir (login, caches). Default: `<dir of DATABASE_PATH>/claude`,
or `<cwd>/data/claude` when `DATABASE_PATH` is unset. In Docker it is `/data/claude` (Dockerfile and compose set it), on the data volume.

## One-time login

The spawn uses `CLAUDE_CONFIG_DIR` and `HOME` from the rules above, so log in with the same values. `claude auth` has
`login`, `logout` and `status` (`claude auth login` is the same as `claude login`):

```
docker compose exec -it planner env CLAUDE_CONFIG_DIR=/data/claude HOME=/data/claude/home claude auth login
docker compose exec planner env CLAUDE_CONFIG_DIR=/data/claude HOME=/data/claude/home claude auth status
```

(The compose service is `planner`.) Locally, run the same with `CLAUDE_CONFIG_DIR=$PWD/data/claude HOME=$PWD/data/claude/home`
(create the `home` dir first), not a bare `claude login`, otherwise the login lands in your own `~/.claude` and the app cannot see it.

## Live isolation check (optional, not run in CI or verify.sh)

`node scripts/agent-isolation-check.mjs` spawns the real planner-style runner with a prompt
asking Claude to list the tools, agents and CLAUDE.md instructions it sees, and prints the reply. It makes a real model
call under your login. Expect no tools other than Task, only the `explainer` agent and no CLAUDE.md content.

## Check that it works

1. Open the app and press Run now.
2. Look at the run history in the app. `agent: ok` means Claude ran. `fallback` means the deterministic plan was used.
3. For a quick check of the login, run the `claude auth status` command above.

## Local demo with the fake runner

```
PLANNER_CLAUDE_BIN=$PWD/tests/fixtures/planner/fake-claude.mjs npm run dev
```

Then press Run now. The fake runner returns a canned plan and uses no login or network.

## One real smoke test (owner)

The runner passes `--tools Task` to allow subagents. Newer CLI versions may call that tool "Agent".
Run one real plan with a real login. If the run shows `fallback` and the error mentions the tool name,
change `Task` to `Agent` in `src/lib/agent/cli/index.ts`.

## Assistant

- With `ANTHROPIC_API_KEY` in the server `.env` it answers through the API. Without a key it falls back to the Claude Code CLI; it is disabled (503) only when neither works.
- The default model is Haiku. If a Haiku reply is not valid, it retries once with Sonnet.
- Each user can choose Haiku or Sonnet (`prefs.planner.assistantModel`).
- The month's spend estimate is summed from the `assistant_usage` table using a built-in price table.
- Limit: 30 requests per hour per user. Failed requests count too.

### Claude Code fallback

- The assistant uses the Claude Code CLI (your subscription) instead of the API when:
  the key is unset, the API returns 401/403, a billing or credit error, or a network error or 5xx that persists after one retry.
- It does not fall back on 429, 400 or invalid output. Those keep the normal behaviour (Haiku then Sonnet retry, then 502).
- Log in once on the server: `docker compose exec -it planner env CLAUDE_CONFIG_DIR=/data/claude HOME=/data/claude/home claude auth login`.
- Set `PLANNER_CLAUDE_BIN` to use a different binary than `claude`.
- The CLI always runs Sonnet (`--model sonnet`) with no tools and a 120 second timeout. The Haiku/Sonnet choice applies to the API only.
- Subscription usage limits apply. CLI asks are logged with cost 0 and shown as "N asks via Claude Code subscription (not billed)".
- The page badge shows which backend answered: "Claude Code subscription" or "API key".
