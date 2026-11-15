# Part: plan-lab

An offline optimisation loop: an Opus **builder** proposes planner variants (placement algorithm + agent setup), an Opus **critic** reviews the calendars they produce, and a harness scores each variant on quality and cost. The goal is the cheapest variant whose calendars are still realistic and meet the criteria.

## Owner's words
"I want to create a continuous testing environment where I have an opus agent that reviews created calendars and an opus agent which creates the dual algorithm and agent setup which creates calendars. I want them to run against each other, honing the cheapest algorithm + AI solution for creating a realistic calendar which meets the criteria. This can exist within the repo itself but will not be active during standard runtime. It should be run with data from the milo.vonklis user to optimise (this program will be run on the system which the database is within). It can be run at runtime as a background task, but ensure that my local Claude will have some visibility into them."

## Where things stand
- Nothing is built. This brief is the only artefact.
- The pipeline to optimise is extract → place → validate → review → apply (`src/lib/planner/index.ts`, described in `docs/agent.md`). The criteria are `docs/scheduling-spec.md` plus the owner quotes in `docs/handoff/planner-blocks.md` and `docs/handoff/planner-judgment.md`.
- Seams that already exist: `PLANNER_INSTRUCTIONS_DIR` (swap prompt files with no rebuild), `PLANNER_CLAUDE_BIN`, `RunDeps` injection in `src/lib/scheduler/run.ts`, `validate()` in `src/lib/planner/place/validate.ts`, seeded throwaway DBs (`tests/fixtures/judgment-seed.ts`).
- Seams that are missing and this part must add (small, default behaviour unchanged):
  - Model per stage is hard-coded `"sonnet"` at `src/lib/agent/extractor.ts:165`. Make it a parameter (none / haiku / sonnet per stage).
  - `envelopeValue` (`src/lib/agent/cli/index.ts:181`) discards the CLI envelope's cost and token fields. Return them so each planner run has a measured cost.
  - `runPlanner` always calls `writePlannedSessions` (`src/lib/planner/index.ts:288`), which pushes to Google. Add a dry-run path that returns the placed rows instead.
  - Placement constants (chunk sizes, routine windows, free floor, project minimums, freeze window) are inline in `src/lib/planner/place/place.ts` and `inputs.ts`. Gather the ones worth tuning into one typed config object with today's values as defaults.

## Done means
1. **Lives apart.** Code in a top-level `lab/` folder (not under `src/`). Nothing in `src/` imports it; a test asserts that. It is not in the Next build or started by `src/instrumentation.ts`. With no lab command run, production behaviour is byte-for-byte unchanged apart from the four seams above.
2. **Data.** `lab snapshot --user <email>` copies the live SQLite DB with the better-sqlite3 backup API into a lab working folder, keeps only that user's rows, and deletes `linked_accounts` tokens, auth sessions and other credentials from the copy. The lab only ever opens the snapshot. It never runs sync, never writes to Google, never writes to the live DB. The user email comes from the flag or `LAB_USER_EMAIL`; it is not written into committed files.
3. **Scenarios.** From the snapshot, build a fixed set of replay scenarios: the same data planned at several `now` points (e.g. Sunday weekly build, mid-week, a heavy-deadline week, a holiday week), with prior planner output cleared. Split into a tuning set (builder sees results) and a held-out set (builder never sees it; used only for promotion).
4. **Candidate.** One candidate = placement config + stage setup (extractor on/off + model, reviewer on/off + model, rule-only fallback as a legal option) + an instruction directory + context limits (events/emails per call). Stored as a folder with a manifest so any run can be reproduced.
5. **Harness.** Runs a candidate over the scenarios in dry-run mode and records per scenario: the calendar, validator result, questions and warnings raised, wall time, measured cost and tokens per stage.
6. **Scoring, in this order.**
   - Hard gate, plain code: `validate()` clean, nothing frozen/locked moved, every spec category rule holds. A failure disqualifies the candidate; no critic call is spent on it.
   - Deterministic metrics, plain code: deadline slack, meal and sleep windows hit, free-time floor, homework-block sizes, fragmentation, day-to-day churn against the previous plan.
   - Critic (Opus): scores realism and judgment against a written, versioned rubric taken from the spec. It sees calendars only: not which candidate made them, not their cost. Output is schema-checked JSON: per-criterion scores, concrete defects with the block they refer to, and suggested new stress scenarios.
   - Calibration: the current production setup is re-scored every round as an anchor. If its score moves more than a set tolerance, the round is marked unreliable and not used for promotion.
7. **Loop.** Each round: builder reads the leaderboard, critic defects and tuning-set metrics, then proposes the next candidates → harness → gate → metrics → critic → leaderboard. Objective: lowest cost per planner run among candidates at or above a quality bar, where the bar starts at the production anchor's score. Keep a quality/cost Pareto front, not one winner. Critic-suggested stress scenarios join the tuning set only after the gate confirms they are valid data.
8. **Limits.** Hard budget per round and per session (dollars and wall time), a lock so only one loop runs, stop after K rounds with no Pareto improvement, clean stop on SIGTERM with state resumable.
9. **Builder scope.** Tier 1: the builder edits only candidate folders (config + instruction files). Tier 2, behind a flag: it may edit `src/lib/planner/place/**` in a git worktree on a `lab/*` branch, and the candidate is that commit; `scripts/verify.sh` must pass before the harness runs it. Neither tier ever touches main. Promotion is a human-reviewed PR produced by `lab promote <candidate>`, which copies the winning config and instruction files into `src/`.
10. **Running.** `npm run lab -- <snapshot|run|status|stop|promote>`. `run` detaches as a background process on the machine that holds the DB. A compose service under `profiles: ["lab"]` sharing the data volume is the Docker route, so `docker compose up` alone never starts it.
11. **Visibility for the owner's local Claude.** Everything is plain files under one folder (default `<dir of DATABASE_PATH>/lab/`, overridable):
    - `status.json`: state, round, current step, pid, budget used, last heartbeat, last error.
    - `leaderboard.md` and `leaderboard.json`: every candidate with quality, cost, gate result, Pareto flag.
    - `events.jsonl`: append-only log of every step and agent call with cost.
    - `rounds/<n>/`: candidate manifests, calendars, critic reports, builder rationale.
    - `npm run lab -- status` prints the same summary; `--json` for machines. `docs/lab.md` explains the layout so a fresh Claude session can find and read it.
    - Calendars and critic reports contain personal data: the folder is gitignored and outside the repo by default. Only code, the rubric and docs are committed.
12. **Tests** with the fake CLI (`tests/fixtures/planner/fake-claude.mjs`) and a seeded DB: snapshot strips credentials and other users; dry-run writes nothing; gate rejects an overlapping plan; budget stop; resume after kill; critic never receives candidate identity or cost; `src/` does not import `lab/`.

## Owns
- `lab/**`, `tests/lab/**`, `docs/lab.md`, `package.json` (`lab` script, a TS runner dev dependency if needed), `docker-compose.yml` (profiled service only), `.gitignore`, `.dockerignore`.
- Small seam edits only: `src/lib/agent/extractor.ts`, `src/lib/agent/reviewer.ts`, `src/lib/agent/cli/index.ts`, `src/lib/planner/index.ts`, `src/lib/planner/inputs.ts`, `src/lib/planner/place/**` (config extraction, no behaviour change; existing tests stay green untouched).

## After
planner-blocks (merged, #44)

## Mode
pr

## Tier
Tier: opus — experiment design, two-agent loop, and safety around real user data.

## Decisions so far
- Builder and critic are Opus, spawned through the existing CLI path and subscription login (`PLANNER_CLAUDE_CONFIG_DIR`). Their cost is tracked against the lab budget but is not part of a candidate's cost: only what a production planner run would spend counts.
- The critic keeps the existing isolation flags and no tools. The builder needs file tools, so it runs with its working directory set to the candidate folder (or the worktree in tier 2) and a tool allowlist limited to reading and editing there; no network, no shell beyond what tier 2 verification needs.
- "The model never places blocks" stays true for every candidate. Variants differ in placement code/config and in how much model judgment is used around it.
- Cost is measured from the CLI envelope, not estimated from prices.
- Read-only towards the outside world: no sync, no Google writes, no Gmail access, live DB opened only to take the snapshot.

## Open questions for the owner
- **Which user.** The request names `milo.vonklis`. Confirm the exact email on the `users` row before the first snapshot; the snapshot command should fail loudly if it matches zero or more than one user.
- **Where it runs.** Options: (a) inside the app container via the profiled compose service, sharing the data volume and the container's Claude login; (b) on the host against a bind-mounted data folder. (a) is the default here because the DB and login already live in the volume. With (a), the local Claude reads the output through a bind mount of the lab folder or `docker compose exec`; pick one.
- **Budget.** Per-session dollar cap and how many rounds per night. Opus on both sides with several scenarios per candidate is the expensive part; suggested start: 3 candidates per round, 4 tuning scenarios, critic only on gate-passing candidates.
- **Quality bar.** Start at "no worse than today's setup on the critic rubric and every deterministic metric", or allow a small drop for a large cost cut?
- **Tier 2.** Allow the builder to change placement code from the start, or only after tier 1 (config + prompts + models) stops improving? Suggested: tier 1 first.
- **One user's data.** Tuning on a single student's weeks can overfit. Suggested mitigation is the held-out set plus critic-written stress scenarios; adding synthetic users is out of scope unless asked.
