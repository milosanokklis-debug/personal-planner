# Plan lab audit: round 5 promotion (PR 52)

Documentation for the owner. It has scores and ids only. No calendar content, no names, no course codes.
The tuned user is resolved by email local part; the address is never written here.

**The good bar was not met in any round.** The promoted candidate is the most reliable one the run produced, not a
candidate that reached the bar. The gain is mostly critic-scored. Metrics rose only +0.027.

## 1. Promoted candidate and lineage

| Item | Value |
|---|---|
| Run | `run-2026-11-15-3`, branch `origin/lab/run-2026-11-15-3` |
| Promoted | round 5 winner `production-A1-9f9dad-A3-0b6cd3-A1-294361-A1-89bd52` (short id 89bd52) |
| Run commit | d0d2a6d |
| Base | 36c47e6 |
| Lineage | production, A1-9f9dad (r1, 60e5b74), A3-0b6cd3 (r2, 3b658a1), A1-294361 (r4, 78bfc00), A1-89bd52 (r5, d0d2a6d) |
| Round 8 | local only at 90f08f1. Never pushed. |
| PR | number 52 in the planner repo |
| Branch commits | 7ef0c0b (pin clock), 9462b01 (round 5 code and tests), dad51f5 (red test), 8b91565 (defaults), 810a6de (audit handoff doc), 5a9de3a (test cleanup) |

The scored config differs from the code defaults at d0d2a6d: `defaultEstimateMin` 45 (default was 30) and
`blockTitleItems` 3 (default was 0). Production passes no `placement` override (`src/lib/planner/index.ts:26,149`;
the option comes only from the lab harness). So the two values were put into `DEFAULT_PLACEMENT_CONFIG`
(`src/lib/planner/place/config.ts:15-16`). Without that, production would not run what was scored.
`lab promote` was not used: it opens its own PR and writes `lab/promoted/`. Files came from d0d2a6d by checkout.

## 2. The change in plain words

- Meals are placed in order, with a 90 min gap between them. If that cannot fit, the gap relaxes.
- Meals prefer a time near the preferred one.
- A meal-gap warning is raised only when the gap is over 330 min and a fixed or soft block of 2 h or more fills it.
- Short chunks join a block of the same kind.
- Merged blocks get names, up to 3 items ("Homework: A, B, C" style). `blockTitleItems 0` keeps "Homework time".
- The default task estimate goes from 30 to 45 min.

Code: `src/lib/planner/place/{config,merge,place}.ts`, identical to d0d2a6d except the two default values, plus one doc comment (config.ts:9).

Other changes, with reasons:

| File | Change | Reason |
|---|---|---|
| `tests/calendar-merge/finish-edit-api-2.test.ts` | Date pinned (7ef0c0b) | Expected 2026-11-18, got 2026-11-17 near midnight. It also stopped the lab's round 8 push (pre-push verify). Passes in UTC, America/New_York, Pacific/Kiritimati. No `it` removed. |
| `tests/planner/place-block-title.test.ts` | generic title now asserted with `blockTitleItems 0`; defaults give the named title | Default title is now named. |
| `tests/planner/place-join.test.ts` | fixture pins `blockTitleItems 0` | Test is about joining, not titles. |
| `tests/lab/seams.test.ts:141` | expected estimate 30 to 45 | New default. |
| `tests/planner/blocks-homework.test.ts` | pinned `blockTitleItems 0` | Test is about homework blocks, not names. |
| `tests/planner/blocks-persist.test.ts` | filter matches "Homework: " | Named title. |
| `tests/planner/place-promoted-config.test.ts` (new) | defaults equal the manifest literal; `place()` with defaults equals `place()` with the explicit object | Pins what was scored. |
| `tests/planner/place-{meal-order,meal-gap}.test.ts` | new, unchanged from d0d2a6d | Candidate tests. |

Where titles are used: `apply.ts:9-10` keys rows on `category|title|start|end`;
`google/planner-calendar.ts:144` compares the Google summary with the title. See section 11.

## 3. Scores

Critic mean is 1-5, same round. Quality = 0.6 * critic (scaled to 0-1) + 0.4 * metrics.

| Round | Production critic / metrics / quality | Candidate critic / metrics / quality |
|---|---|---|
| r1 | 2.818 / 0.6466 / 0.5314 | A1-9f9dad 2.859 / 0.6541 / 0.5404 |
| r2 | 2.744 / 0.6526 / 0.5226 | A3-0b6cd3 2.942 / 0.6682 / 0.5586; A1-753ec9 2.917 / 0.6682 / 0.5549; A2-5f3132 2.909 / 0.6674 / 0.5533 |
| r3 | unreliable (usage limit, all degraded, no critic) | none |
| r4 | 2.804 / 0.6517 / 0.5313 | A1-294361 3.098 / 0.6807 / 0.5870; A3-1868d5 3.133 / 0.6470 / 0.5787; A2-da2bd4 3.077 / 0.6391 / 0.5672 |
| r5 | 2.594 / 0.6486 / 0.4985 | **A1-89bd52 3.212 / 0.6754 / 0.6020**; A3-515bed 3.206 / 0.6661 / 0.5973; A2-381cdd 3.176 / 0.6569 / 0.5891 |
| r6 | 2.594 / 0.6459 / 0.4975 | all 3 proposals rejected (one touched personal data in code, scrub) |
| r7 (unreliable) | 2.545 / 0.6459 / 0.4902 | A2-c2c700 3.321 / 0.6379 / 0.6034; A1-a290f9 3.285 / 0.6322 / 0.5956; A3-fee0bd 3.291 / 0.6256 / 0.5939 |
| r8 (local only) | 2.630 / 0.6459 / 0.5029 | A1-a5f097 3.382 / 0.6196 / 0.6051; A2-0fb0e6 and A3-375592 gate fail (usage limit) |

Per criterion, round 5, tuning scenarios, mean:

| Criterion | Production | 89bd52 |
|---|---|---|
| fixed-commitments | 3.80 | 3.76 |
| sleep | 4.20 | 4.18 |
| meals-realistic | 1.73 | 2.94 |
| routines-flexible | 2.60 | 3.41 |
| homework-blocks | 1.00 | 3.47 |
| deadlines | 2.27 | 2.65 |
| free-time | 2.67 | 2.94 |
| soft-commitments | 2.73 | 2.94 |
| projects | 1.93 | 2.71 |
| overflow-honesty | 2.87 | 3.12 |
| stability | 2.73 | 3.06 |

Metrics, round 5:

| Metric | Production | 89bd52 |
|---|---|---|
| score | 0.6486 | 0.6754 |
| mealSleepHit | 0.977 | 0.977 |
| freeFloorMet | 0.242 | 0.242 |
| blockSizeShare | 0.838 | 0.917 |
| churn | n/a | 0.0275 |

The gain is mostly critic-scored: homework-blocks 1.00 to 3.47 and meals-realistic 1.73 to 2.94.
Metrics moved by +0.027 (0.6486 to 0.6754). Meal/sleep hit and free floor did not move.
Fixed-commitments and sleep are flat or down by 0.02-0.04.

## 4. Why this one is the most reliable

- Paired same-round critic difference vs production, per scenario: +0.618 (n 15, sd 0.186, se 0.048), 15 of 15 wins.
- Production's own per-scenario critic sd on the same plans across r5-r8 is 0.152 (n 15). The margin is about 4 times that.
- Round 5 was a reliable round. Pairing in one round cancels anchor drift.
- Metrics beat production (0.6754 vs 0.6486). The r7 and r8 winners fall below production on metrics.
- Held-out gate passed (critic 3.09, best held-out score of any reliable winner).

| Other candidate | Paired margin | Why not |
|---|---|---|
| r4 A1-294361 (parent) | +0.294 (n 13, sd 0.124, se 0.034, 13/13) | about half the margin |
| r5 A3-515bed | +0.612 (15/15) | quality 0.5973 vs 0.6020, inside noise; 89bd52 has better metrics |
| r7 A2-c2c700 | +0.776 (15/15) | unreliable round (anchor 2.485 vs 2.818); metrics 0.6379 below production |
| r8 A1-a5f097 | +0.752 (15/15) | quality 0.6051 vs 0.6020 is +0.003, inside noise; metrics 0.6196 below production 0.6459; held-out "harness timeout"; never pushed |

Production round means on r5-r8 were 2.594, 2.594, 2.545, 2.630.
No re-score was run: pairing already cancels drift and the margin is about 13 se. A re-score costs about USD 25
under a usage limit that broke r3, r5 and r8.

## 5. What the evidence does not show

- **The bar was never met.** Not in any round.
- Anchor drift: production on non-stress scenarios scored 2.818, 2.768, n/a, 2.768, 2.576, 2.616, 2.485, 2.636
  (tolerance 0.3). It drifted, and r7 was marked unreliable.
- Quality is not anchor-adjusted across rounds. Only same-round paired differences are trusted.
- Stress scenarios joined mid-run: 2 in r1, 2 in r2, 2 in r4 (tuning set 9 to 15). Rounds are not strictly like for like.
- Usage-limit faults hit r3, r5 and r8. r3 had no critic. In r5 the reviewer stage failed on 2 held-out scenarios, so
  the held-out run was degraded. In r8 two candidates failed the gate.
- Round 6 rejected all 3 proposals, one for personal data in code.
- Production never ran on held-out scenarios.
- Only one held-out scenario is recorded (weekly-2026-11-16). The bar check stops at the first, so only it is stored.
- 89bd52 was scored once.
- The critic-only gain on named titles may be partly cosmetic. A named title may read as a better plan to the critic;
  the metrics barely moved.
- One user only.

Held-out, one scenario recorded:

| Round | Candidate | Critic | Metrics | Note |
|---|---|---|---|---|
| r1 | winner | 2.45 | 0.646 | |
| r2 | winner | 2.91 | 0.645 | |
| r4 | winner | 2.64 | 0.645 | |
| r5 | 89bd52 | 3.09 | 0.645 | gate pass, degraded by reviewer stage failure |
| r7 | winner | 3.00 | 0.621 | |
| r8 | a5f097 | n/a | n/a | gate fail, harness timeout |

## 6. Rubric and bar

`lab/rubric.md` v1. Bar, on every held-out scenario: gate passes, critic mean at least 4.0, no criterion below 3,
metrics at least 0.85, meal/sleep hit at least 0.95, free floor met every day. Best held-out critic was 3.09 and
metrics 0.645. On tuning, free floor was met at 0.242. Not met.

## 7. Cost

| Round | Candidate harness (USD) | Builder + critic (USD) |
|---|---|---|
| r1 | 9.05 | 3.44 |
| r2 | 21.85 | 5.53 |
| r3 | 4.28 | 0.82 |
| r4 | 25.80 | 6.71 |
| r5 | 29.70 | 6.90 |
| r6 | 7.39 | 3.27 |
| r7 | 29.51 | 7.53 |
| r8 | 20.27 | 4.87 |

Totals: candidate 155.72 (includes held-out), overhead 39.06, total 194.78.

## 8. Faults

- Rate-limit backoffs: r4 6, r5 22, r8 135.
- Run 11:18Z 2026-11-15 to 01:23Z 2026-11-16. It ended `state=error`: the round 8 push was stopped by the pre-push
  verify (date-flaky `finish-edit-api-2.test.ts:74`), then the controller stopped the loop.
- r3, r5, r8: usage limit, stage-failed extractor or reviewer, degraded candidates.
- r6: proposals rejected, one by the scrubber.
- r7: anchor drift, unreliable.
- 2026-11-16: PR 52 CI failed once on `tests/planner/blocks-persist.test.ts:175` (merged block title order). Cause:
  placement jobs with equal deadline, priority and rank were ordered by `ref`, a random uuid, so the item order in the
  title varied per run (about 1 in 2 locally); the new assertion had pinned one arbitrary order. Fix: title is now a
  tie-break before `ref` in `place/place.ts`, the assertion expects `Homework: Paper, Quiz prep`, and a shuffle
  regression test was added. Fixed after the supervisor exited, without the independent verifier's verdict.

## 9. Reproduce

Run from `projects/personal-planner`. The lab data is under `.lab` (gitignored, holds real calendar data).

1. `npm run lab -- snapshot --user <email local part>` writes a one-user, secret-free snapshot (`docs/lab.md`).
2. `npm run lab -- status --json` shows the run. `cat .lab/current` gives the run id.
3. Read rounds: `.lab/runs/run-2026-11-15-3/rounds/<n>/summary.json` (winner, `sums[].ms` metrics),
   `critic.json` (scores), `leaderboard.md`. Committed story: `lab/history/<n>.md` on `origin/lab/run-2026-11-15-3`.
4. Re-score: use the candidate commit (d0d2a6d) as the base, start a bounded run
   (`npm run lab -- run --new --max-rounds 1`) and compare with production in the same round (paired difference).
   Do not compare across rounds. Expect about USD 25 and a possible usage limit.

## 10. Roll back

Three options, smallest first.

1. Two-value fallback, keeps the placement code: in `src/lib/planner/place/config.ts` set `defaultEstimateMin` to 30 and
   `blockTitleItems` to 0. Titles go back to "Homework time" / "Task time". These tests pin the new defaults or the
   named titles and fail with the fallback, so change them or revert their edits with it:
   `tests/planner/place-promoted-config.test.ts` (new; LITERAL and the AC-2.3 case),
   `tests/lab/seams.test.ts:141` (expects 45),
   `tests/planner/blocks-persist.test.ts:55,175` (filter `startsWith "Homework: "`), and
   `tests/planner/place-block-title.test.ts:42` (the "defaults name them" case).
2. Revert the squash commit of PR 52. Find it with `gh pr view 52 --json mergeCommit` (or `git log --grep "#52"`).
   Then `git revert <sha>` and open a PR.
3. Image: `docker-compose.yml` has `build: .` and no `image:` tag, and the repo has no git tags. No tagged image
   exists. Rebuild from the reverted main (section 11, step 2).

Rolling back does not undo what the first replan wrote: Google summaries stay named until the next replan
rewrites them, and new task row ids are not restored.

## 11. After merge

Run from the host checkout `/home/agent/code/new_ai_setup/projects/personal-planner`. Not run by this audit.
Each claim names its source.

| Claim | Source |
|---|---|
| One service `planner`, built from the repo (`build: .`), port 3000, `restart: unless-stopped`; no `image:` tag | `docker-compose.yml` |
| DB is `/data/planner.db` on the named volume `planner-data` (compose adds the project name, so the volume is likely `personal-planner_planner-data`; confirm with `docker volume ls`) | `docker-compose.yml` (`DATABASE_PATH`, `volumes`) |
| The DB uses WAL, so a plain file copy can miss recent writes | `src/lib/db/index.ts:13` |
| The image is built by `npm run build` and run by `node server.js` | `Dockerfile` |
| Migrations run at every start, in `register()` via `migrate(getDb())`, tracked in `_migrations` | `src/instrumentation.ts:5`, `src/lib/db/index.ts:28-42` |
| This PR adds no migration and nothing under `src/lib/db` | `git diff origin/main...HEAD --stat` on the branch: 12 files before this doc, only `src/lib/planner/place/*` in `src/`, the rest tests |
| The scheduler starts with the app unless `DISABLE_SCHEDULER=1`; cron `0 6,12,18 * * *` America/New_York, all users | `src/instrumentation.ts:6`, `src/lib/scheduler/schedule.ts:4-14` |

Steps:

1. Back up the DB first. Use SQLite's online backup, which is safe with WAL:
   `sg docker -c "docker compose exec planner node -e \"require('better-sqlite3')('/data/planner.db').backup('/data/planner.bak.db').then(()=>console.log('ok'))\""`
   then copy it out: `sg docker -c "docker compose cp planner:/data/planner.bak.db ./planner.bak.db"`.
   This is a suggestion built from the compose file and the DB module. It was not run, and the better-sqlite3
   import path in the runtime image was not checked. If it fails, stop the service and copy the volume instead.
   Keep the backup out of git.
2. Rebuild and restart: `sg docker -c "docker compose up -d --build"` (`docker-compose.yml` defines the build; the
   service restarts on the new image).
3. On start, `migrate()` runs. It applies nothing new from this PR.
4. Trigger a fresh plan for one user: press "Run now" (`src/components/shell/run-now-button.tsx`; also
   `planner-run-button.tsx` and `calendar-actions.tsx:128`). It calls `POST /api/runs` (`src/app/api/runs/route.ts`),
   which runs `runForUser(user, "manual")` for the signed-in user only. Otherwise wait for the next cron slot
   (06:00, 12:00 or 18:00 New York time), which runs all users (`src/lib/scheduler/run.ts:77`).
   A run is sync, then plan (`run.ts`, `runForUser`).
5. That run writes to Google Calendar. `runPlanner` calls `writeSessions` unless `dryRun`
   (`src/lib/planner/index.ts:234`), which calls `writePlannedSessions` for task, project and uncategorised rows
   (`index.ts:386-402`). It does nothing (status `skipped`) only when the user has no linked Google host account
   (`src/lib/integrations/google/planner-calendar.ts`, the `if (!acct)` branch).
6. Named titles reach Google. The event summary is `s.title` (`planner-calendar.ts:115`). On the first replan after
   deploy, an unlocked task or homework row whose title changes is deleted and a new row is inserted with no
   `external_event_id`. Google gets a POST for the new event (`planner-calendar.ts:172`) and a delete for the old one
   (`planner-calendar.ts:190-198`). A kept row is PATCHed only when its summary differs (`planner-calendar.ts:163`).
   So the new events get new ids once, as in step 7. This is expected.
7. Unlocked task rows get new ids once. `apply.ts:9-10` keys rows on `category|title|start|end`. A new title means the
   old row is not reproduced: it is deleted and a new row is inserted with a new id (`apply.ts:38-41`, `72-98`), once,
   at the first replan. Locked and user rows are untouched (`apply.ts:41` deletes only `locked = 0`, source
   agent or deterministic). Later replans reproduce the named titles and keep ids.

## 12. Iterate next

- Fix anchor drift, and report quality adjusted by the anchor.
- Phases B-D: config values, extractor and reviewer instructions, stages and models. Only phase A produced the winners.
- Use held-out better: run production on held-out and store every held-out scenario, not the first.
- Cost pass: the candidate harness is about 80 percent of spend.
- Rate-limit handling: back off on the usage limit, and do not score a degraded round.
- Pin flaky tests in lab prechecks (the clock pin here was found only at push).
- Exclude `.lab` from tsconfig and eslint.
- Score a promoted candidate more than once before promotion.
