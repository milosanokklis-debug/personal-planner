# Work mode

A full-screen dashboard for coding projects and personal tasks. It's styled after a dark three-column "activation dashboard": a left nav, a centre column, and a right Agent panel. You open it from **Work mode** in the main sidebar (desktop and mobile). The top-left mark and **Back to calendar** return to `/calendar`.

## Where

| URL | What |
|---|---|
| `/ops/work-mode` | Overview: stat cards, activity dot-matrix, projects table, and all charts (work and personal) |
| `/ops/work-mode/work` | Work tab: coding projects (hub jobs by repo), pending questions, PR and quota stats. No calendar or hub tasks. |
| `/ops/work-mode/work/<owner>~<repo>` | One project selected: its jobs, its questions and its thread in the Agent panel |
| `/ops/work-mode/personal` | Personal tab: personal-lane hub tasks by kind, deadlines, completion, and the personal thread |

The pages live in the route group `src/app/(work-mode)/ops/work-mode/`, which has its own layout (no `(app)` sidebar). They sit under `/ops`, so `src/proxy.ts` already protects them. Each page calls `requireUser()`; the APIs call `requireApiUser()`, and POST also checks `originOk`.

Code:
- UI: `src/components/work-mode/`
- Data: `src/lib/ops/work-mode*.ts`, `threads.ts`, `engine.ts`, `usage-samples.ts`
- Tests: `tests/work-mode/`

## Data sources

All hub calls run on the server (`withHub`). The browser only calls the planner's own `/api/ops/*`.

- **Loader** `loadWorkMode(db, lane)`:
  - Makes four independent hub calls in parallel: jobs, tasks (all four statuses), events (the last 12 weeks, at most 5 pages of 1000), and usage.
  - A failed call leaves only its block `null`; that widget shows "Hub unavailable".
  - The hub round is cached in memory for 30 s.
  - `GET /api/ops/work-mode?lane=` returns the same view.
  - `lane` filters tasks and the task charts. Jobs are coding projects in either lane, so they are never filtered (the table shows each project's lane).
- **Aggregation** `work-mode-stats.ts`:
  - Pure, client-safe functions.
  - Days are calendar days in `America/New_York`.
- **PRs** are inferred from hub jobs, not GitHub:
  - opened = the first progress entry with a PR link, else the job's last activity;
  - closed = a `done`/`failed`/`dead` job with a PR, at its last activity.
- **Task completion**: `task.progress` events with `answer: "done"`, or `task.updated` events with `status: "done"`. Each task counts once per day.
- **Quota history**: the hub keeps only the current state.
  - The minute tick (`src/lib/ops/tick.ts`, loop `usage`) samples `getUsage()` into `ops_usage_samples`. It writes on a change, or every 15 min.
  - It keeps 30 days.
  - Until the first sample, the chart says it is collecting.

## Threads (Agent panel)

- **Routing**: a message goes to the same concierge as the chat (`sendToConcierge`), never as a draft job.
  - The conversation is `work:<owner>/<repo>` for a project, or `personal`.
  - The text starts with a tag line: `[project: owner/repo · lane: work]` or `[lane: personal]`.
  - The mapping is in `src/lib/ops/engine.ts`, so another engine per lane can plug in there.
- **Outbox**: `ops_thread_messages` follows the chat's outbox behaviour but has its own table and flush.
  - The message is stored first, then sent, oldest first.
  - It stays queued while the concierge is unreachable.
  - It fails after 60 refused tries, or at once for a bad request.
  - The minute tick flushes it, also when the hub is not configured.
- **API**: `GET/POST /api/ops/threads?lane=&project=`. POST returns 200 (sent), 202 (queued) or 409 (`id_taken`).
- **Client**: it makes the message id, shows the message at once, then reconciles with the server's answer. A retry reuses the id.
- **Dictation** (`use-dictation.ts`) uses the Web Speech API (continuous, interim results).
  - Final text is appended to the box and is never sent automatically.
  - Esc stops it.
  - If the browser has no speech API, the mic is disabled with an explanation.
- **Engine switch** (top of the panel): a Work | Personal radio group that opens the Work or Personal page and its thread.

## Limits

- Quota history starts when this is deployed.
- PR "closed" comes from job state, not GitHub.
- The concierge had only been used with conversation `owner`. If it rejects other ids, thread messages stay queued; `last_error` shows why.
- Events carry no lane, so the activity charts cover both lanes. Completions are placed in a lane by looking up their task.
- If 12 weeks hold more than 5000 events, later days are not loaded. They show dimmed as unknown, with a note under the chart.
