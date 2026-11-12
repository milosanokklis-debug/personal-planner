# planner — scheduled Sonnet agent, memory, assistant chat

## Idea (owner's words, condensed)
The base app must not need an API key: at each poll it runs a new Sonnet agent to schedule things, with a memory model
that remembers user decisions and boundaries. It should also use the owner's API key to take specific asks from the
user to plan out different things. It finds time in the calendar for goals and schedules sessions with to-do lists.

## This part
Implement core's `runPlanner(user)` contract:
- Deterministic slot finder: given events, goals (duration, frequency, preferred times, deadlines), boundaries (sleep, no-work hours, buffers) → candidate free slots. Unit-tested.
- Scheduled agent: spawn `claude -p --model sonnet` (Claude Code CLI logged in with the owner's subscription; no API key) with a JSON context (calendar, goals, free slots, memories, new emails/assignments) and a strict JSON output schema (sessions with start/end/goal/todo items, new memory proposals). Validate output; on failure fall back to the deterministic plan. Never let the agent overwrite user-locked sessions. Save to sessions/todos, then call sync's `writePlannedSessions` if available. Docker image must include the Claude CLI and document `claude login` on the server.
- Memory: memories table UI (view, edit, delete, pin); agent proposes memories, user decisions (accept/reject/move a session) are recorded as memories automatically.
- Assistant page: chat for specific asks ("plan my week around finals") using the Anthropic API via `ANTHROPIC_API_KEY` from server .env only; disabled gracefully when unset. Latest Sonnet model id.
- Tests with a fake CLI runner; no real model calls in CI.

## Done means
"Run now" produces a plan from fixtures via the fake runner; real CLI path documented; assistant works with a key and hides without one; verify.sh green.

Owns: src/lib/planner/**, src/lib/memory/**, src/lib/agent/**, src/app/api/planner/**, src/app/api/assistant/**, src/app/(app)/assistant/**, src/app/(app)/memory/**, migrations prefixed planner-*, docs/agent.md
After: core
Mode: pr
Tier: opus — agent design, scheduling algorithm and safety of automated edits
