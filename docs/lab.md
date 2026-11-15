# Plan lab

The plan lab tunes the planner offline. It never touches the live app. This guide is for the owner and for a fresh Claude session that has to run or read a run.

## What it is

- A builder (a `claude` run in a git worktree) proposes candidate planner changes. Each round it proposes 3 candidates.
- A harness runs each candidate and the production planner on saved scenarios.
- A blind critic (another `claude` run) scores the resulting calendars. It does not know which candidate made which plan.
- Quality comes first. Quality is 0.6 of the critic mean (1 to 5, scaled to 0-1) plus 0.4 of the metrics score. A candidate that fails the gate scores 0.
- Cost is recorded in the leaderboard and status. It never ranks candidates, except as a tie-break between equal quality.
- The builder works in phases. It may change only what the phase allows:
  - A: placement code.
  - B: placement config values.
  - C: the extractor and reviewer instruction files.
  - D: stages on or off, and the model per stage.
- A phase moves on after K = 3 rounds without a real gain (more than 0.01). A critic defect can send the run back to an earlier phase once.
- Held-out rule: the round's best candidate also runs on held-out scenarios. The builder never sees them, and they never feed its tuning. The stop bar is checked on them only.

## What the host needs

- Node 22 or newer.
- The `claude` CLI, logged in on the host. Lab spawns, including the planner the harness runs, use the host `~/.claude` login (or `LAB_CLAUDE_CONFIG_DIR`) and the `claude` binary (or `LAB_CLAUDE_BIN`). Their `HOME` is `LAB_DIR/claude-home`, and they run with `--no-session-persistence`. The harness sets this as `PLANNER_CLAUDE_CONFIG_DIR`, `PLANNER_CLAUDE_HOME`, `PLANNER_CLAUDE_NO_PERSIST` and `PLANNER_CLAUDE_BIN`.
- Git push access to `origin`. The run pushes its branch each round, and `promote` pushes a PR branch.
- `gh` for `lab promote`.
- Docker for `snapshot` without `--from`. If plain `docker` gets "permission denied", the lab retries through `sg docker -c`.

## Commands

Run from `projects/personal-planner`: `npm run lab -- <command>`.

| Command | What it does |
|---|---|
| `snapshot [--user <email or local part>] [--from <db file>]` | Writes a one-user, secret-free copy of the planner DB to `LAB_DIR/snapshot`. The user comes from `--user` or `LAB_USER_EMAIL`. `--from` reads a DB file. Without it the lab copies the DB out of the docker container. |
| `scenarios` | Builds scenarios from the snapshot into `LAB_DIR/scenarios`. Prints how many are held out. `run` builds them if `index.json` is missing. |
| `run [--foreground] [--new] [--max-rounds N] [--max-hours N]` | Starts a run. Default is a detached background process that logs to `runs/<id>/lab.log`. `--foreground` stays attached. It resumes the unfinished current run unless `--new`. |
| `status [--json]` | Shows the current run and its top 5 passing candidates. |
| `stop` | Asks the running run to stop (SIGTERM). |
| `promote <round> [--run <id>]` | Turns one round into a PR branch. `--run` defaults to the current run. |

`run` needs a snapshot first. Only one run can hold the lock at a time.

### Environment variables

| Variable | Use |
|---|---|
| `LAB_DIR` | Lab data directory. Default: `.lab` in the project. It is gitignored. |
| `LAB_USER_EMAIL` | Default for `snapshot --user`. |
| `LAB_CONTAINER` | Docker container to copy the DB from. Default `personal-planner-planner-1`. |
| `LAB_DOCKER` | Docker binary. Default `docker`. |
| `LAB_BACKOFF_MS` | Base wait after a rate limit. Default 60000. It doubles each try, up to 30 minutes. |
| `LAB_CLAUDE_BIN` | `claude` binary for lab spawns, builder, critic and harness planner. Default `claude`. |
| `LAB_CLAUDE_CONFIG_DIR` | Claude config dir (the login) for the same spawns. Default `$HOME/.claude`. Must be an absolute path. |
| `LAB_CHECKOUT` | The git checkout the run branches from. Default: the current directory. |

## LAB_DIR layout

```
LAB_DIR/
  snapshot/            planner.db, meta.json (user_id, taken_at, source)
  scenarios/           index.json plus one folder per scenario (db.sqlite, scenario.json)
  claude-home/         HOME for lab claude spawns
  worktrees/<id>/      the run's git worktree
  lock                 pid of the running lab
  current              id of the current run
  runs/<id>/
    status.json        live status, rewritten every 30 s
    state.json         loop memory, used to resume
    leaderboard.md     all candidates, sorted by quality
    leaderboard.json   the same rows as data
    events.jsonl       one event per line, with a timestamp
    lab.log            output of the background process
    rounds/<n>/        proposals.json, results.json, critic.json, summary.json
    work/<n>/          candidate manifests and harness output
```

`status.json` fields: `state`, `run_id`, `round`, `step`, `pid`, `phase`, `cost_so_far` (`candidate`, `overhead`), `heartbeat`, `last_error`, `branch`.

`state` is `running`, `stopped`, `done` or `error`. Steps in a round: `builder`, `manifests`, `prechecks`, `harness`, `critic`, `heldout`, `round-files`, `history`, `scrub`, `commit`, `leaderboard`. At the end, `step` equals the final state (`done` or `stopped`).

Leaderboard columns: `round`, `candidate`, `quality`, `critic_mean`, `cost_usd`, `gate` (`pass`, `fail`, `degraded` or `rejected`), `phase`, `best`.

## Reading a run from a fresh Claude session

1. `cat $LAB_DIR/current` gives the run id. Or run `npm run lab -- status --json`.
2. Read `runs/<id>/status.json`. Check `state`, `step`, `heartbeat` (fresh means under 5 minutes) and `last_error`.
3. Read `runs/<id>/leaderboard.md`.
4. Tail `runs/<id>/events.jsonl`. Look for `backoff`, `builder-failed`, `code-rejected`, `harness`, `stage-failed`, `calibration`, `stop-bar`, `scrub`, `best-redacted`, `commit-blocked`, `best-stale`.
5. Open `runs/<id>/rounds/<n>/`. `summary.json` names the winner. `critic.json` has the scores and defects.
6. For the committed story, read `lab/history/<n>.md` and `lab/history/BEST.md` on the run branch.

### Events worth knowing

| Event | Meaning |
|---|---|
| `harness` | One candidate ran on the tuning scenarios: `candidate`, `cost_usd` (measured), `scenarios`. |
| `stage-failed` | A stage the candidate enabled (`extractor` or `reviewer`) was unavailable, so its plan used the fallback. Fields: `candidate`, `stage`, `scenarios`, `error` (personal data redacted). The candidate is `degraded`: gate `degraded`, quality 0, it cannot win. |
| `best-redacted` | `lab/history/BEST.md` had personal data and was redacted before the commit. |
| `best-stale` | The commit was blocked while this round had a new best (or `BEST.md` was rejected). `BEST.md` on the branch is behind `state.json`. |

The `scrub` event lists `hits` as `{file, termHash}` (a sha256 prefix of the term), never the term. A blocked round resets the reliable-rounds streak to 0.

## Rubric and good bar

`lab/rubric.md` holds the 11 critic criteria, the metric weights and the good bar. The owner edits it. The lab never does. Its hash is stored with the run. A run refuses to resume if the rubric changed. Start a new run with `--new`.

The bar, on every held-out scenario: gate passes, critic mean at least 4.0, no criterion below 3, metrics score at least 0.85, meal and sleep hit at least 0.95, free-time floor met every day.

The critic also scores a fixed anchor plan (the production planner) every round. If that score drifts more than 0.3 from round 1, the round is marked not reliable. An unreliable round cannot become the new best.

## Git

- Each run has a branch `lab/run-<date>-<n>`, with a worktree under `LAB_DIR/worktrees`.
- One scrubbed commit per round, authored by `plan-lab <plan-lab@localhost>` (set on the commit command only, your git config is untouched), pushed to `origin`. Code or config that a better candidate kept is in it.
- `lab/history/<n>.md` holds that round's scores and rationale. `lab/history/BEST.md` holds the best candidate so far.
- The lab never merges. `npm run lab -- promote <round>` builds `lab/promote-<id>-<round>` off `origin/main`, with that round's code and config diff and `lab/promoted/<id>-<round>.json`. It pushes and opens a PR with `gh`. A human reviews and merges it.

## Data rules

- The snapshot keeps one user. It blanks credential columns and wipes the session tables.
- The live DB is opened read-only, and only to take the snapshot. The lab uses no sync, Google or Gmail.
- Personal data lives only under the gitignored `LAB_DIR`.
- Committed history has scores and rationale only.
- A scrubber builds a denylist from the snapshot (names, emails, titles, and so on). It drops single words that are very common (`sleep`, `lunch`, `homework`...), that already occur in the base tree, or that are short numbers and times. Emails, addresses and multi-word titles stay strict. It matches whole words only and checks every staged line and path. Matches in `lab/history/` are redacted. Matches in code reject the code. If personal data remains, the commit is blocked and the round state is rolled back (`commit-blocked` event).

## Stopping and resuming

The run ends as `done` when:

- the bar is met on every held-out scenario in two reliable rounds in a row, or
- every phase has plateaued.

It ends as `stopped` when `--max-rounds` or `--max-hours` is reached, or when it gets SIGTERM or SIGINT. `npm run lab -- stop` sends SIGTERM, but only to a pid that `status.json` vouches for (same pid, heartbeat under 5 minutes old). The run stops between steps and reverts any half-written files.

To resume, run `npm run lab -- run` again. It continues the unfinished current run. A `done` run is not resumed. Use `--new` to start a fresh one.

## Stress scenarios

After the critic scores the tuning scenarios, its suggested stress scenarios (a `now` inside the snapshot window, taken_at -7 days to +28 days, not equal to an existing `now`) are tried on the production anchor. At most 2 are accepted per round and 6 per run. A suggestion is kept only if production passes the gate on it. Kept ones join `scenarios/index.json` as `tuning` scenarios (never held-out) and count from the next round. Rejected `now` values are remembered and not retried. Events `stress-accepted`, `stress-rejected` and `stress-skipped` carry no description; the description is only in `rounds/<n>/stress.json`, never in `lab/history` or git. Calibration compares the anchor on non-stress scenarios only. Adding stress scenarios changes the tuning set, so quality across rounds is not strictly like for like, and the reliable streak restarts when the set grows.

## Known limits

- The builder pre-checks (typecheck, lint, vitest) and the harness run with the full environment and no filesystem sandbox. Rely on container isolation.
- Gate inputs come from planner code the builder can edit. This assumes a trusted builder.
- Churn (the stability term) compares each plan with the best candidate's plan for that scenario from the last round that set a new best; before any best exists, with the production anchor's plan from the same round. It is a leaderboard metric (`churn`, mean over tuning scenarios).
- The production anchor runs from a pristine worktree `worktrees/<run-id>-anchor` (the run's base commit), so builder edits never reach it. It is kept with the run worktree.
