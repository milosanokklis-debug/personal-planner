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

## One-time login

The CLI keeps its login in `/data/claude` (`CLAUDE_CONFIG_DIR`), on the data volume.

```
docker compose exec app claude login
```

Locally, run `claude login` on your machine.

## Check that it works

1. Open the app and press Run now.
2. Look at the run history in the app. `agent: ok` means Claude ran. `fallback` means the deterministic plan was used.
3. For a quick check of the login, run `docker compose exec app claude -p "say hi"`.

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
- Log in once on the server: `docker compose exec app claude login`.
- Set `PLANNER_CLAUDE_BIN` to use a different binary than `claude`.
- The CLI always runs Sonnet (`--model sonnet`) with no tools and a 120 second timeout. The Haiku/Sonnet choice applies to the API only.
- Subscription usage limits apply. CLI asks are logged with cost 0 and shown as "N asks via Claude Code subscription (not billed)".
- The page badge shows which backend answered: "Claude Code subscription" or "API key".
