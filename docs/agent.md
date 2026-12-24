# Golem Planner agent and assistant

## What runs when

The scheduler runs at 06:00, 12:00 and 18:00 America/New_York (`0 6,12,18 * * *`).
A run for a user is skipped when nothing changed since the last run ("no changes").
The weekly build of next week is due from Sunday 18:00 and on Monday. It is not skipped.
If the Sunday build was missed, any later run in that week catches up: it builds the current week
from last week's recurring sessions, copying only sessions that start in the future, once.
"Run now" in the app starts a manual run.

## Pipeline

Each run goes: extract, place, validate, review, apply. Code is in `src/lib/planner/index.ts`.
The model never places blocks. Placement is plain, deterministic code.

1. Extract. Rules in `src/lib/triage/index.ts` run first. The extractor agent (`src/lib/agent/extractor.ts`) then classifies new or changed events, turns emails and Canvas assignments into to-dos with estimates. It never asks the user anything.
2. Place. `src/lib/planner/place/place.ts` puts blocks in free time. `src/lib/planner/inputs.ts` builds its input.
3. Validate. `src/lib/planner/place/validate.ts` checks: no overlaps, every task before its deadline, routines present, a free block after each task block. A real error stops the run: nothing is written and the summary has the error.
4. Review. The reviewer agent (`src/lib/agent/reviewer.ts`) adds warnings. It never edits blocks, and any question it returns is discarded.
5. Apply. `src/lib/planner/apply.ts` writes the sessions, then they are pushed to the calendar.

If a fixed commitment leaves no room for a routine, its window end moves back 2 h, up to twice. Sleep is never widened.
Overflow cut order (`src/lib/planner/place/overflow.ts`): free time above the floor, project time above the weekly minimum, routines down to their minimums, then the fewest soft commitments that save a deadline, each with a note on it.

## The six categories

Defined in `src/lib/planner/place/types.ts` (`SessionCategory`). Full rules are in `docs/scheduling-spec.md`.

- fixed: fixed time, never dropped.
- soft: fixed time, may be dropped with a warning.
- routine: has a window and a minimum length. It shrinks, never dropped.
- task: done before its deadline, never dropped.
- project: has a weekly minimum and can be deferred.
- free: a protected daily minimum (default 60 min).

Triage maps `essential` to fixed, `optional` to soft, `noise` to hidden.
An event the extractor marks `ask`, an `essential` below 0.6 confidence or an `essential` from email becomes fixed with an "Assumed fixed" note.

## Instruction files

The agents get their instructions from two files:

- `src/lib/agent/instructions/extractor.md`
- `src/lib/agent/instructions/reviewer.md`

`src/lib/agent/instructions/index.ts` reads the file from disk on every run. There is no cache, so an edit applies on the next run with no rebuild.
To change behaviour, edit the file and run the planner again. Set `PLANNER_INSTRUCTIONS_DIR` to read them from another folder.
If the file is missing, unreadable or empty, that agent call fails with a clear message. The planner then uses the fallback below.

## Models

- Extractor: Sonnet.
- Reviewer: Sonnet.

Both agents run through `runJudgment` in `src/lib/agent/extractor.ts`: no tools, isolated (see below), 240 second timeout, output checked against a JSON schema.

## Fallback

- Extractor fails (missing instruction file, timeout, bad output): `fallbackClassify` in `src/lib/triage/index.ts` classifies by rules. Anything unsure becomes fixed with an "Assumed fixed" note. Email to-dos come from regex candidates, and Canvas assignments become tasks. The summary says `agent: fallback` and `fallback: true`, and a warning explains why.
- Reviewer fails: the run goes on. The summary says `review: failed` and a warning says the plan was not reviewed.
- Placement is the same engine in both cases.

## Incremental runs and frozen sessions

- Anything starting in the next 3 hours is frozen (`FREEZE_MS` in `src/lib/planner/inputs.ts`).
- Sessions that are locked, moved by the user, user-made, done or skipped are never moved.
- Only the rest is re-placed.
- A run is skipped when nothing changed.
- When only questions were answered, only the dates in each question's `affected_dates` are replanned (`src/lib/triage/replan.ts`).
- An event goes to the extractor only when it is new or its content hash changed. Answered events are not re-sent unless the time, title or status changed.

## Questions loop

The planner never asks the user questions (owner decision 2026-11-13, [calendar-merge.md](handoff/calendar-merge.md)).
Emails become to-dos. A doubtful event becomes fixed with an "Assumed fixed" note, and the owner corrects it in the calendar event's details:

- Always required: class essential.
- Skip this: class noise.
- Skip all like this: noise, plus a rule for all events like this one (calendar and title).

The `questions` table, its API routes and `QuestionStack` are legacy: nothing creates questions and no screen shows them.
Answers stored earlier are still read (`ANSWER_CLASS` in `src/lib/triage/actions.ts`): required, optional, skip and skip_all.

After an answer, the affected dates are replanned. An answer stays valid until the item changes.
Memories and the profile (`src/lib/memory/profile.ts`) are given to both agents.
Priorities (`src/lib/memory/priorities.ts`) rank items inside a category. They never move an item to another category.

API routes:

- `GET /api/questions` (`src/app/api/questions/route.ts`): list questions.
- `POST /api/questions/[id]` (`src/app/api/questions/[id]/route.ts`): body `{ answer, text? }`.
- `PATCH /api/planner/triage/[eventId]` (`src/app/api/planner/triage/[eventId]/route.ts`): `action` is `always_required`, `skip` or `skip_all_like_this`.
- `GET`, `PUT /api/planner/profile` (`src/app/api/planner/profile/route.ts`): read and edit the profile.
- `GET`, `POST`, `PATCH /api/priorities`, and `PATCH`, `DELETE /api/priorities/[id]` (`src/app/api/priorities/route.ts`, `src/app/api/priorities/[id]/route.ts`): the Priorities page.

## Tests and fixtures

- `tests/fixtures/judgment/week.ts`: a sample week.
- `tests/fixtures/judgment-seed.ts`: seeds a throwaway database.
- `tests/judgment/e2e.test.ts`: end-to-end test of the pipeline.
- `tests/fixtures/planner/fake-claude.mjs`: fake `claude` binary. Set `PLANNER_CLAUDE_BIN` to use it.

## Safety rules

- Sessions that are locked, made by the user, done, skipped or in the past are never moved or dropped.
- Every placed block fits a free slot that respects the boundaries and existing events.
- Links on to-dos come from the event or email the agent names. The app looks the link up. Agent-written URLs are not used.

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
call under your login. Expect no tools, no agents and no CLAUDE.md content.

## Check that it works

1. Open the app and press Run now.
2. Look at the run history in the app. `agent: ok` means Claude ran. `fallback` means the deterministic plan was used.
3. For a quick check of the login, run the `claude auth status` command above.

## Local demo with the fake runner

```
PLANNER_CLAUDE_BIN=$PWD/tests/fixtures/planner/fake-claude.mjs npm run dev
```

Then press Run now. The fake runner returns a canned plan and uses no login or network.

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
