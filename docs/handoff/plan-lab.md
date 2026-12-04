# Part: plan-lab

An offline optimisation loop: an Opus **builder** proposes planner variants (placement algorithm + agent setup), an Opus **critic** reviews the calendars they produce, and a harness scores each variant. **First run: the goal is the best possible schedule. Cost is measured and recorded but is not an objective yet**; the owner will add cost-saving later, using the same loop.

## Owner's words
"I want to create a continuous testing environment where I have an opus agent that reviews created calendars and an opus agent which creates the dual algorithm and agent setup which creates calendars. I want them to run against each other, honing the cheapest algorithm + AI solution for creating a realistic calendar which meets the criteria. This can exist within the repo itself but will not be active during standard runtime. It should be run with data from the milo.vonklis user to optimise (this program will be run on the system which the database is within). It can be run at runtime as a background task, but ensure that my local Claude will have some visibility into them."

Follow-up, 2026-11-15: "in the container works for me, but on host it would be good for me to gain visibility on it, so that would be preferred. No spending cap, I want it to run until it creates a good output, with stages being stored in github commits under its own branch so I can come back to it. Builder should start with placement code, then alter settings, prompts and models. Realistically, for this first run through I only want it to make an optimal schedule, later on I will implement cost saving measures."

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
7. **Loop.** Each round: builder reads the leaderboard, critic defects and tuning-set metrics, then proposes the next candidates → harness → gate → metrics → critic → leaderboard. Objective for this run: highest quality (critic rubric plus deterministic metrics), with the production anchor as the floor. Cost and tokens per planner run are still recorded for every candidate so the later cost pass has a baseline, but they do not rank candidates and stages may use any model. Critic-suggested stress scenarios join the tuning set only after the gate confirms they are valid data.
8. **Builder phases, in this order.** The builder moves to the next phase when the current one has stopped improving for K rounds, and may return to an earlier one if the critic's defects point there.
   - A. Placement code: `src/lib/planner/place/**`, `inputs.ts`, and related planner code.
   - B. Settings: the placement config values.
   - C. Prompts: the extractor and reviewer instruction files.
   - D. Models and stage setup: which stages run and on which model.
   All edits happen in a git worktree on the run's branch (item 10), never in the owner's main checkout. `npm run typecheck`, lint and the planner tests must pass before the harness runs a candidate; a candidate that needs a test changed must say why in its rationale, and may not delete or skip tests.
9. **Stopping.** No spending cap (owner's decision). The loop runs until the output is good: every held-out scenario passes the hard gate and meets the "good" bar on the critic rubric and deterministic metrics for two rounds in a row, or all four phases have plateaued. The bar is written down in the rubric file before the first round and is not changed mid-run. Also required: a lock so only one loop runs, back-off and retry on CLI rate limits instead of failing, clean stop on SIGTERM or `lab stop` with state resumable, and an optional `--max-rounds` / `--max-hours` flag that is off by default.
10. **Stages in git.** Each run gets its own branch `lab/run-<date>-<n>`, pushed to GitHub. One commit per round: the candidate's code/config/prompt changes plus `lab/history/<round>.md` (what changed, why, scores per criterion, gate result, measured cost, which candidate is currently best). The best candidate so far is tagged or noted in `lab/history/BEST.md` so the owner can check out any stage. Committed history contains scores and rationale only: no calendars, event titles, email subjects or critic quotes of them. The branch never merges itself; promotion is a human-reviewed PR produced by `lab promote <round>`.
11. **Running.** `npm run lab -- <snapshot|run|status|stop|promote>`, on the **host** (owner's preference, for visibility). `run` detaches as a background process. The host needs Node 22, the `claude` CLI logged in, and git push access. The live DB is in the `planner-data` Docker volume, so `lab snapshot` must reach it: either switch compose to the documented `./data:/data` bind mount, or have `snapshot` copy the DB out with `docker compose exec`/`docker cp`. Pick whichever needs no change to the running app; the app container itself is never modified or restarted by the lab.
12. **Visibility for the owner's local Claude.** Everything is plain files under one folder (default `.lab/` in the host checkout, gitignored, overridable):
    - `status.json`: state, round, current step, pid, phase, cost so far, last heartbeat, last error.
    - `leaderboard.md` and `leaderboard.json`: every candidate with quality, measured cost, gate result, phase, best-so-far flag.
    - `events.jsonl`: append-only log of every step and agent call with cost.
    - `rounds/<n>/`: candidate manifests, calendars, critic reports, builder rationale.
    - `npm run lab -- status` prints the same summary; `--json` for machines. `docs/lab.md` explains the layout so a fresh Claude session can find and read it.
    - Calendars and critic reports contain personal data: the folder is gitignored and outside the repo by default. Only code, the rubric and docs are committed.
13. **Tests** with the fake CLI (`tests/fixtures/planner/fake-claude.mjs`) and a seeded DB: snapshot strips credentials and other users; dry-run writes nothing; gate rejects an overlapping plan; stop bar and plateau stop; rate-limit back-off; resume after kill; round commits contain no personal data; critic never receives candidate identity or cost; `src/` does not import `lab/`.

## Owns
- `lab/**`, `tests/lab/**`, `docs/lab.md`, `package.json` (`lab` script, a TS runner dev dependency if needed), `.gitignore`, `.dockerignore`.
- Small seam edits only: `src/lib/agent/extractor.ts`, `src/lib/agent/reviewer.ts`, `src/lib/agent/cli/index.ts`, `src/lib/planner/index.ts`, `src/lib/planner/inputs.ts`, `src/lib/planner/place/**` (config extraction, no behaviour change; existing tests stay green untouched).

## After
planner-blocks (merged, #44)

## Mode
pr

## Tier
Tier: opus — experiment design, two-agent loop, and safety around real user data.

## Decisions so far
- Builder and critic are Opus, spawned through the `claude` CLI on the host. Their cost is logged separately from a candidate's cost (what one production planner run would spend).
- The critic keeps the existing isolation flags and no tools. The builder needs file tools, so it runs with its working directory set to the run's worktree and a tool allowlist limited to reading and editing there plus the verification commands; no network.
- Runs on the host, not in the container. The lab's planner stages point `PLANNER_CLAUDE_CONFIG_DIR` at a lab-owned folder on the host, not at the container's login.
- User: the `users` row whose email has local part `milo.vonklis` (Gmail). The full address goes in `LAB_USER_EMAIL` in the host's untracked `.env`, not in committed files. `snapshot` fails loudly on zero or several matches.
- No spending cap; quality first; cost optimisation is a later run (items 7 and 9).
- Builder order: placement code, then settings, prompts, models (item 8).
- "The model never places blocks" stays true for every candidate. Variants differ in placement code/config and in how much model judgment is used around it.
- Cost is measured from the CLI envelope, not estimated from prices.
- Read-only towards the outside world: no sync, no Google writes, no Gmail access, live DB opened only to take the snapshot.

## Open questions for the owner
- **What "good" means in numbers.** The loop needs a fixed bar to stop on (item 9). Draft the rubric and bar from `docs/scheduling-spec.md` first and show it to the owner before the first long run.
- **Is the GitHub repo private?** Round commits are kept free of personal data either way, but the answer decides how much detail `lab/history` may carry.
- **One user's data.** Tuning on a single student's weeks can overfit. Mitigation here is the held-out set plus critic-written stress scenarios; adding synthetic users is out of scope unless asked.
