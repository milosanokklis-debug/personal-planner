# ops-web: the planner as the system's website

web-full adds the inbox, concierge chat, approvals, replanning, estimates, settings, the work lane, the activity page
and Cloudflare Access sign-in: see [web-full.md](web-full.md).

The planner now shows hub tasks, creates and tracks coding jobs, answers the controller's questions, registers
devices and places work blocks on the Planner Google calendar. This page records how the planner is built (so the
extension keeps it), the settings ops-web needs, and where sign-in stands.

## How the planner is built (unchanged by ops-web)

- **Stack.** Next.js 16 App Router (`output: "standalone"`), React 19, TypeScript, Tailwind 4 and shadcn-style
  components on `radix-ui`. One Node process serves pages and API routes and runs the 6/12/18 ET cron
  (`src/instrumentation.ts`). Details: `docs/architecture.md`.
- **Host.** A Docker container on the host my-pc, built from the `Dockerfile` and started with `docker compose`
  from `/path/to/personal-planner`. Since ops-web it is local only (owner's decision,
  2026-11-25): compose publishes port 3000 on `127.0.0.1` only, so the site is `http://localhost:3000` on the host.
  It is not reachable over Tailscale (`100.64.0.1:3000` worked before) and has no public hostname. `APP_URL` in
  `.env` must be `http://localhost:3000`, or Google login and the Origin check fail.
- **Storage.** One SQLite file (`better-sqlite3`, WAL) at `/data/planner.db` inside the named volume
  `personal-planner_planner-data`. Migrations in `src/lib/db/migrations/` run at container start. Per-user settings
  live in `user_settings.prefs` (JSON).
- **Sign-in.** On localhost: none, see "Sign-in: no login on localhost". Otherwise Google OAuth (arctic, scopes `openid email profile`) for users listed in `ALLOWED_EMAILS`, then
  an httpOnly `session` cookie (30-day sliding expiry, capped at 90 days from sign-in). The login redirect is `APP_URL` + `/api/auth/google/callback`.
  Every state-changing API route checks that `Origin` equals `APP_URL`'s origin, or, with no `Origin` header, that
  `Sec-Fetch-Site` is `same-origin` (`src/lib/auth/origin.ts`).
- **Google data access.** Accounts are linked separately (`/api/integrations/google/callback`) with
  `gmail.readonly`, `calendar.readonly` and `calendar.events`. Tokens are stored encrypted (`TOKEN_ENCRYPTION_KEY`).
  Those scopes cannot create calendars, so the owner made the "Planner" calendar by hand (`docs/setup-google.md`
  section 11).
- **Model use.** The planner's own assistant and plan runs spawn the Claude Code CLI. The ops-web pages and the
  "Plan my week" scheduler use no model at all.

## Settings ops-web needs

The owner puts these in the planner's `.env` (the compose `env_file`). Agents never read or write that file.

| Variable | Value |
|---|---|
| `OPS_HUB_URL` | `https://hub.example.com` |
| `OPS_HUB_ACCESS_CLIENT_ID` | Client id of the Cloudflare Access service token `ops-hub-smoke` |
| `OPS_HUB_ACCESS_CLIENT_SECRET` | Its client secret |

They are the same names as in `~/.config/ops-hub/access.env`. Without them the ops pages say the hub is not
configured, and the calendar keeps working.

### Phone notifications (web push, hub contract v3.88)

Optional. Six public Firebase web values, read by the server at runtime (not `NEXT_PUBLIC_*`, so an image built
without them still works). Without all six, the "Phone notifications" control in Ops settings shows "not configured".

| Variable | Where to find it |
|---|---|
| `FIREBASE_WEB_API_KEY` | Firebase console > Project settings > General > Your apps > the Web app's config: `apiKey` |
| `FIREBASE_WEB_AUTH_DOMAIN` | the same config: `authDomain` |
| `FIREBASE_WEB_PROJECT_ID` | the same config: `projectId` |
| `FIREBASE_WEB_MESSAGING_SENDER_ID` | the same config: `messagingSenderId` |
| `FIREBASE_WEB_APP_ID` | the same config: `appId` |
| `FIREBASE_WEB_VAPID_KEY` | Project settings > Cloud Messaging > Web Push certificates: the key pair |

Use the same Firebase project as the hub's `FCM_SERVICE_ACCOUNT`. The browser's FCM token goes to the hub through
`POST /api/ops/push`, which calls the hub's `POST /push/register` with platform `web`. The service worker
(`public/sw.js`) shows the push and opens its link. What a push carries per lane:

| Lane of the console or job | title | body | link |
|---|---|---|---|
| personal | `Personal console replied` / `Personal job needs you` | first 140 chars of the reply (markdown stripped) / of the HELPMEE reason | `/ops/voice` / `/ops/jobs/<id>` |
| hub | `Hub console replied` / `Hub job needs you` | same as personal | same |
| work | `Work console replied` / `Work job needs you` | empty: no work text leaves the hub through Google | same |
| the Concierge | `Concierge replied` | empty: a reply may name work jobs | `/ops/work-mode/concierge` |

The site's backend calls the hub's `/v1` routes with `@ops-hub/client`, sending the token as
`CF-Access-Client-Id` and `CF-Access-Client-Secret`. The browser never calls the hub.

### Owner actions are recorded as the owner (hub contract v3.29)

On an owner action (answer a question, approve, reject, job chat, drive, submit, cancel, a console message) the
backend also forwards the owner's own Access JWT, the `Cf-Access-Jwt-Assertion` Cloudflare put on the request, to the
hub as `X-Owner-Access-Jwt`. Background calls (tick, sync, replan, page reads) do not send it. The hub then records
`person:<owner email>` instead of `service:<client id>`, so Builders treat the answer as the owner's decision. The
hub accepts it only after the owner sets three hub Worker secrets (ops-hub `docs/deploy.md`):

| Hub secret | Value |
|---|---|
| `OWNER_FORWARD_CLIENT_IDS` | The planner's service-token client id (`OPS_HUB_ACCESS_CLIENT_ID`) |
| `OWNER_FORWARD_AUD` | The AUD tag of the planner's own Access application (the planner's `ACCESS_AUD`) |
| `OWNER_EMAILS` | The owner's email |

The planner and the hub must be in the same Access team. Until the secrets are set, or in local mode (no Access JWT),
the hub records `service:*` as before.

`@ops-hub/client` 0.70.0 (contract v3.122: `getBoardPmLog` and `getLanePmLog`, the live log of a board's project manager; v3.121: what a project's finish depends on, on `BoardOverview`; v3.120: `runs_without_cost` and `usage_incomplete`, a project's cost totals; v3.118: `getManagedMode` and `setDefaultMode`; v3.119: `scheduled` on a board's jobs; v3.115: `fast_fixes` on `Board` and `Project`; v3.113: `getBoardChat`, the chat with a board's project manager; v3.109: `sendBoardMessage` and `Board.log`; v3.108: `limits` and `limits_draft` on `Project`; v3.111: `RefDeletion` and `approveRefDeletion`; v3.110: `startCredential`, `credential`, `sendCredential` and `cancelCredential` with `seal` from `@ops-hub/client/seal`, and `branchRepairs`, `branchRepair`, `approveBranchRepair` and `declineBranchRepair`; v3.107: `startMcpLogin` and `ClaudeLogin.connection`, the sign-in to a lane's MCP server; v3.105: `startClaudeLogin`, `claudeLogin`, `sendClaudeLoginCode` and `cancelClaudeLogin`, the Connections page's Claude sign-in; v3.99: `closedJobs` filters `group` and `failed`; v3.97: the Taskmaster's checks, `listChecks`, `jobCheck`, `listOwnerTodos`, `completeOwnerTodo` and `dismissOwnerTodo`; v3.95: `closedJobs`, a lane's closed jobs by completion date; v3.92: the Concierge's own console, `postConciergeMessage`, `conciergeConsole` and `conciergeMessages`; v3.87: `setProjectLabel` and the project `label`; v3.63: `Job.handoff_at`, when the handoff was last stored; v3.47: `listJobs` filters `open` and `progress_since`, `Job.progress_truncated` and
`changes()`, on top of the hub lane and `HubRepos`, v3.39's start of several project sections at once, v3.37's project
estimate rows, projects with their doc, sections, changes and usage, the per-lane project usage cap, job estimates, the
job drive, the Qualifier chat, the lane console, usage windows, agent runs and the PR record) is vendored as
`vendor/ops-hub-client-0.70.0.tgz`. The release is on a private repo, so CI and the Docker build cannot download it.
0.70.0 has no release yet; it was packed (`npm ci` at the repo root, then `cd packages/client && npm pack`, which
builds first) from the ops-hub branch `ops/acf4b434-b503-4724-af65-69769a5961bf` at 7159071. Treat a missing `handoff_at` or `label` as null (an older hub).
Replace it with the release asset once `client-v0.70.0` is cut. To update it:

```bash
gh release download client-v<version> -R milosanokklis-debug/ops-hub -p 'ops-hub-client-*.tgz' -D vendor --clobber
npm install ./vendor/ops-hub-client-<version>.tgz
```

## Pages and routes

All pages need the planner's own sign-in (`src/proxy.ts` gates `/ops/*`). Every route checks the session, and every
state-changing route checks the Origin. Only the server talks to the hub.

| Page | What it does |
|---|---|
| `/ops/tasks` (Hub tasks) | Open and in-progress hub tasks grouped by kind, sorted by due date, with the importance star and the source link. Mark done, change the estimate, add a manual task. |
| `/ops/jobs` (Jobs) | Two tabs, Personal (green, the default) and Work (blue), set by `?lane=`; a missing or unknown lane is Personal. Each tab shows only its lane's jobs, stats and devices. New coding task (a v3 draft through `POST /api/ops/coding`) starts on the tab's lane; there is no direct v1 job form. The job list refreshes every 10 s and shows each job's state and a coloured lane badge. Open questions have an answer box. The devices panel registers a device (name, lane, starting on the tab's lane, pasted public key) and lists devices with their last heartbeat, marked stale after 5 minutes. |
| `/ops/schedule` (Work plan) | "Plan my week", "Preview (writes nothing)", and the schedule goals form. |
| `/calendar` | The existing view. It also shows the Plan my week blocks as items on the Planner calendar, read from the local table `ops_blocks`. It never calls the hub. |

| Route | Hub call |
|---|---|
| `GET /api/ops/status` | `GET /health` only. It also returns `configured` and the local count of future blocks, `futureBlocks`. It works without the hub. |
| `GET, POST /api/ops/tasks`, `PATCH /api/ops/tasks/:id` | `GET /v1/tasks?status=open` and `?status=in_progress`, `POST /v1/tasks/upsert` (source `manual`), `PATCH /v1/tasks/:id` |
| `GET /api/ops/jobs`, `POST /api/ops/questions/:id/answer` | `GET /v1/jobs`, `POST /v1/questions/:id/answer` (`POST /api/ops/jobs` is gone: Next answers 405; jobs are made with `POST /api/ops/coding`) |
| `GET, POST /api/ops/devices` | `GET /v1/devices`, `POST /v1/devices` |
| `GET, PUT /api/ops/schedule-goals` | none (saved in `user_settings.prefs.ops.schedule`) |
| `POST /api/ops/plan` `{ dryRun?: true }` | `GET /v1/tasks` and `GET /v1/jobs`; then Google Calendar writes to the Planner calendar only |
| `GET /api/ops/kanban/:id` | `GET /v1/boards/:id` and `GET /v1/boards`, each at most once per 30 s for every tab together; answers with the boards of the board's lane only |
| `POST /api/ops/jobs/:id/priority` `{ priority: 0..3 }` | `POST /v1/jobs/:id/priority`; it also drops the kept board reads |
| `GET /api/ops/managed-mode` | `GET /v1/managed-mode`, kept 10 minutes for every tab together; `?refresh=1` reads again at most once a minute |
| `PUT /api/ops/managed-mode` `{ default_mode, confirm_not_ready? }` | `PUT /v1/managed-mode`, only the owner; it also drops the kept read |
| `GET /api/ops/kanban/:id` page load | a project's board also reads `GET /v1/projects/:id` once, never in the 30 s poll |
| `POST /api/ops/projects/:id/state` `{ state }` | `POST /v1/projects/:id/state`; a refusal comes with the hub's reason in `detail`, and the kept board reads are dropped |
| `GET /api/ops/overview` | `GET /v1/boards`, the same kept read as the Kanban page's, and `GET /v1/jobs` for the ETAs |
| `PUT /api/ops/display-zone` `{ timeZone }` | none (saved in `user_settings.prefs.ops.displayTimezone`) |
| `GET, POST /api/ops/pm/:id` `{ text }` | `GET /v1/boards/:id/chat`, read when the log opens and after it changes, at most once per 30 s; at most 10 `GET /v1/jobs/:id` while a message is unread; `POST /v1/boards/:id/messages` |
| `GET /api/ops/pm/:id/log` `?before=` or `?after=` | `GET /v1/boards/:id/pm-log`, the same read at most once per 30 s for every tab together |
| `GET /api/ops/pm/log` `?lane=` and `&before=` or `&after=` | `GET /v1/pm-log?lane=`, kept the same way; only that lane's boards |
| `PATCH /api/ops/projects/:id` `{ goal?, limits? }` or `{ label }` | `PATCH /v1/projects/:id` |
| `POST /api/ops/projects/:id/start` `{ review? }` | `GET /v1/projects/:id`, then the start; a managed project in planning starts only when `review` is its plan as it is now (else 409 `plan_changed`) |

No hub route was missing from contract v1.

## Steps the owner finishes here (hub v3.110)

**A credential for a device** (`credential-form.tsx`, `POST, GET /api/ops/connections/credential`). A `planner-access` row
and the row of a lane server that takes a key have "Add credential" (or "Replace"). The device makes a one-time key pair
first; then the form shows. The browser encrypts the value to that key (`@ops-hub/client/seal`), empties the fields and
sends only the sealed text; the route refuses a body with any other field. "Also store on" starts a request of its own for
each ticked device. The page reads the state every 3 s only while a device gets ready or checks the value and the tab is
visible. `?device=<id>&name=<connection>` scrolls to one row.

**A job's branch moved back** (`branch-repair.tsx`, `POST, GET /api/ops/branch-repairs/[id]`). The job page shows a card per
repair: repo, branch, current and target commit, the commits that go, and why. "Move the branch back" sends the shown tip
and target, and the hub refuses when they are no longer the request's. "Don't do it" declines. The page loads the repairs
once and reads one every 3 s only while it runs and the tab is visible. The commits stay on GitHub, so a leaked secret must
still be replaced.

**One branch or backup tag deleted** (same files, hub v3.111). The card shows the repo, the branch or `deleted/...` tag, the
full commit, its date, the other refs that still hold it, the open pull request the deletion closes, and the device that
keeps the backup; never the commit's message or content. The button names the ref and sends the shown ref, object and commit
once. Then the card shows when it was deleted and where the backup is, or why it was not; a new try is a new request. When
the device never answered, "Go on without it" ends the request.

**Links.** A `helpmee` that starts `branch repair <repo>:` links to that card, one that starts
`ref deletion <repo> <ref>:` to the deletion's, one that starts `connection <name>:` links to
that row of the device that set it (`flagHref` in `src/lib/ops/board.ts`), on the job page and in the inbox. Every route here
takes only the ops owner's own-site requests (`ownerCheck`). From a hub before v3.110 the page says "Not available yet".

When the hub is down, the hub pages say "Hub unavailable". The ops API routes answer 503 `{"error":"hub_unavailable"}`
(or `hub_not_configured` / `hub_unauthorized`), and Plan my week changes nothing. Other hub errors pass through as 400, 404,
409 or 422, or become 502; the hub's detail text stays in the server log. A redirect or 401/403 from Cloudflare Access is never followed, so the token never leaves for
another origin. It shows as "Hub refused the planner".

## Work Mode: the lane console (hub contract v3.16)

`/ops/work-mode` looks like Claude Code: dark, dense, monospace accents, on the `wm-*` tokens. Its home is a dashboard
for the current lane, and there is one console per lane, with no session list and no device picker. The old
dashboards (overview, personal tasks, charts) and the concierge-backed thread are gone from Work Mode. `/ops/tasks`,
`/ops/jobs` and the concierge chat are unchanged.

- **Sidebar.** It lists the active lane's repos, built from that lane's jobs only. A repo in both lanes shows only
  that lane's jobs and questions. Each repo has a state dot (amber needs you, green running, blue review, grey idle) and
  its open owner-question count, and expands to its jobs. Dashboard, Console and New job sit at the top; the current
  one is marked. The words
  **Personal · Work** at the bottom switch the lane: `?lane=`, remembered in the `wm_lane` cookie (query, then cookie,
  then work). The sidebar refreshes every 15 s. On phone width it is a drawer behind the menu button.
- **Dashboard** (`/ops/work-mode?lane=`): one per lane. Every number comes from that lane's jobs only, so a repo in
  both lanes shows only this lane's counts and questions. It loads the job list once on the server (sidebar and
  dashboard share it) and refreshes from `GET /api/ops/console/:lane/dashboard` every 15 s while the tab is visible.
  - **Lane statistics**: open jobs (of all jobs in the lane), needs you (and how many HELPMEE), running (and in
    review), open jobs with a devops flag, done / failed / PRs over the last 7 days, PR pass rate and median build
    time (both inferred from job state and progress, as on `/ops/jobs`).
  - **Needs you**: open jobs that are awaiting approval, needs answers or questions, have an active `helpmee` or
    `question` flag, or have an unanswered owner question (a question with no audience counts as the owner's).
    Closed jobs never show, even with a flag nobody cleared; cleared flags, answered questions and questions for
    BigBossSteven do not count. HELPMEE first, then awaiting approval, then the rest, newest activity first. Each
    job shows its reasons and links to its job page: **Help**, **Approve or reject** or **Answer**.
  - **Repos overview**: repos with at least one open job, newest activity first, each with its status dot, open and
    total job counts, open owner questions and job counts by state (lifecycle order). It links to the repo page.
    Repos with only closed jobs are left out here but still count in the totals.
  - **Console window**: the lane console in a fixed-height box (same polling, Stop, New conversation and composer),
    with **Open full console**. When the hub is down the statistics say why and the console window shows offline.
  - `?about=<job id>` on this route redirects to the console route below, so old links keep working.
- **Board** (`/ops/work-mode/board?lane=`): one lane's work, opened from the rail. Three views in the URL (`?view=`):
  **Projects** (a card per hub project, then per repo outside a project: done, in progress and idea counts, the five
  latest finished jobs), **Board** (Ideas, Planned, In progress, In review, Done; one column at a time on phones) and
  **Done** (by project, then by week or month). Dates are the hub's `closed_at`; a job closed before the hub kept it is
  under "Date not recorded", shown for All time only. Failed and dead jobs show only on a project's timeline. Auditor jobs, update notices and
  cancelled jobs show only with **Show routine and cancelled jobs**.
  **Add idea** saves a draft job that starts only when submitted from its job page. The page reads `GET /v1/jobs?open=1`
  and `GET /v1/jobs/closed` (at most 5 pages of 200) on each load; it does not poll. Until the hub has them it says
  "The hub needs an update before the Board works."
  **A project's timeline**: a project card (or the "Project or repo" filter in the Projects view, `?project=<id or repo>`)
  opens one line of all its jobs, oldest first: finished and failed ones by day, then what happens now, then what is next.
  A summary on top counts each part. A job inside a hub project shows only there, not under its repo. The newest 30 ended
  jobs show first, the rest behind **Show older jobs**. Clicking a job adds `&job=<id>` and opens what it was for, what was
  done, its dates, repos and PR links beside the timeline (a full-height sheet below 1024 px). Nothing can be changed there.
  It reads `GET /v1/jobs/closed?group=&failed=1` (hub v3.99, all time, at most 5 pages of 200) when a project is opened
  and on Refresh, and one job per click; it does not poll. On an older hub it says "The hub needs an update before the
  timeline works." and the rest of the Board works.
- **Kanban** (`/ops/work-mode/kanban/:id`): one page per hub board (each project, and the standing boards of a lane),
  opened from the rail on the lane's General board; **Switch board** lists the boards of that board's own lane and marks
  the managed ones. A project's board also has, at the top, the project's label menu (the Projects view's: ongoing,
  paused, done, archived or an own one), the link **Project page** and **Close project**. Close does what **Archive**
  on the project page does: after a yes it archives the project and opens the project page. It stops no job: running and
  approved ones go on, ones waiting for approval need the owner's own yes, and no new section or scheduled job starts.
  The label "archived" is only a label and closes nothing. A standing board has none of the three.
  A row under the header has the goal on one line, the jobs done, and buttons for the whole goal, the
  **Fast fixes** (a managed project's small early fixes with their state and PRs) and the PM log, one open at a time. A
  plan that waits for approval shows in full under it. Of the six columns, Ideas, Done and Stopped are closed to a count
  that also says how many jobs need the owner; the `wm-kanban-open` cookie remembers the ones the owner opened, for every
  board. A phone shows one column at a time. In each column the jobs that wait for the owner come first, with an amber
  border, a hand and words. A card shows its title, need, state and age, and links to its job, where the priority and
  the PRs are. An open job's priority changes there, or by dragging the card onto P0 to P3 in its own column; when the
  hub refuses, the old value comes back with a message. The page reads again every 30 s while it shows. Offline or with
  the hub down it keeps the last board, says when it was read and stops dragging until a read works. A scheduled draft
  shows under Planned.
  **Plan to approve** shows on a managed project in planning: goal, sections, plan doc and the limits the PM drafted.
  **Approve and start** sends what was shown; if the plan or the limits changed meanwhile, nothing starts and the new plan
  shows. Such a project has a link to this panel where a classic one has Start.
- **Settings** (`/ops/work-mode/settings`, from the rail and the phone's drawer): the time zone Work Mode shows its times in.
  It is saved per user in `user_settings.prefs.ops.displayTimezone` by `PUT /api/ops/display-zone`; without one it is
  America/New_York. It changes neither the hub's `timezone` nor the planner's `user_settings.timezone`. Schedules, quiet
  hours and the daily summary run in the hub's zone, so their times stay in it, marked "ET". The older `/ops` pages keep New
  York time. More Work Mode settings go on this page.
- **ETAs.** Every open job and project shows when it should finish, or the work left and what it waits for
  (`src/lib/ops/eta.ts`, `project-eta.ts`). A started, sized job counts from its "Builder started" entry, so its ETA stays
  the same until a fact changes; past its slow end it says "Running late". Anything else with a time is marked "Rough":
  a job not sized (it takes the range of similar finished jobs) or one still in the queue, behind the open jobs of the
  same repo that the hub claims first. A project adds up its open jobs and unbuilt sections. The server sends the facts
  (`etas.ts`) and the browser writes the text in the user's zone. Reads: `GET /v1/jobs/history` (50 jobs) at most every 6 hours
  for all lanes together and only while something is not sized; one `GET /v1/jobs/:id` per build whose start left the
  list's progress. The Overview takes its projects' facts from `GET /v1/boards` (hub v3.121; an older hub sends none, so its
  projects say "No ETA yet" there).
- **Usage** on a project's page: the runs, cost in USD and tokens as the hub counts them, never added up here. A row says how
  many of its runs reported no cost, and a note says when earlier runs were deleted, so that the real total is higher. An
  older hub sends neither (contract v3.120).
- **Overview** (`/ops/work-mode/overview`): every board of the three lanes with its goal, progress and the PM's last
  action. The boards that need the owner come first, each with links to the jobs. It reads again every 30 s while it shows.
- **Is AI-managed mode ready?** (`/ops/work-mode/readiness`, linked from the Overview): the four conditions for AI-managed
  mode as the main one, each with its number, target, sample and counting rule (the hub's contract v3.118 has the same
  rules), and a short guide. Nothing polls. **Make AI-managed the default** changes the mode the New project form starts
  with; while a condition does not pass, a dialog names it and asks first. **Switch back to Classic** asks nothing.
  Existing projects never change. The form keeps the default it read for up to a day, because it changes only here, and
  starts with Classic when it cannot read it.
- **PM log** (the button on a board and on its overview card; a classic project has no PM): one list, newest on top, of
  what woke that board's PM, its runs and how they ended, its actions, what it raised to the owner, and the messages both
  ways. An entry has its time and a link to its job. **Load older** adds a page. Above the list a line says whether the PM
  works, the first of these that is true:
  - **Not responding**: its PC was last heard over 10 minutes ago, a run goes on for over an hour, or an event waits
    over 15 minutes with no run, limit or hold to explain it.
  - **Working now**, with the event and since when.
  - **At its daily limit**.
  - **n events wait**, with the oldest and what holds it.
  - **Idle**.

  Then the last run and "n of 20 runs today" (UTC). What the hub did not record shows as not recorded or unknown.
  The list starts when the hub and the PC were updated (hub v3.122); older actions and messages are there too.
  With it: write to the PM (it answers in its next run), what it proposes (**Save** applies it; nothing is applied
  without it), and its decisions, preferences and open points. Only an open and visible log reads: every 30 s while the PM
  works, an event waits or a message was just sent, else every 5 minutes, and only what came after its newest entry. On an
  older hub the chat with the PM shows in its place.
- **PM logs of a lane** (`/ops/work-mode/kanban/log?lane=`, linked on the Kanban page): the same list for all boards of
  one lane together, each entry with a link to its board, and above it each board's health line. It reads every 5 minutes, and when the tab shows again.
- **Checks** (`/ops/work-mode/checks?lane=`): the lane's finished jobs by what the Taskmaster found: Waiting, Being checked,
  With problems, Waits for you, Cannot verify, Checked. A row opens to what was tested; a problem row also lists its fix
  jobs. First on the page is **Owner to-do**, the steps only the owner can do. **Done** makes the Taskmaster test the
  job again; **Dismiss** makes its result "cannot verify". The rail item shows how many are open. When the hub setting
  `taskmaster_daily` is 0 the page says the Taskmaster is off. It refreshes every 2 minutes while the tab is visible.
  A job the Taskmaster confirmed shows **Checked by Taskmaster** in every job list, on the Board and on its page. The
  mark goes away when the job reopens, finishes again or gets an open step; the website cannot set it. Lists read the marks on page load,
  at most once a minute per lane. A hub before v3.97 shows none of this.
- **Console** (`/ops/work-mode/console?lane=`): the full-page console, opened from the sidebar. The transcript of owner prompts, console output, collapsed tool calls, status
  lines, hub events (linked to their job) and system notes. While a turn is queued or running it shows a running line
  with the device's status text and **Stop**. **New conversation** resets the session after a confirm. It polls
  `?after=<seq>` every 2 s while a turn is queued, running or stopping, and every 10 s otherwise. Enter sends,
  Shift+Enter adds a line. `?about=<job id>` pre-fills the composer with the job reference.
- **Concierge** (`/ops/work-mode/concierge`, its own tab above the lanes, no `?lane=`): one chat over every lane, with
  its own hub console. A status question is answered from `GET /api/ops/concierge/status`; everything else goes to the
  Concierge's console, which acts in the right lane. "Connect me to the work console" or "talk to hub" makes the chat a
  direct line to that lane's console. "Back to concierge", "back to the concierge" or "concierge, take over" returns.
  The phrase is never sent. In a lane or project console, a job's Qualifier chat or the hands-free voice screen
  (`/ops/voice`) it opens the Concierge. Spoken, it needs no "send that". Unsent text is not sent: a lane console and
  the Qualifier chat keep it as a draft, the voice screen drops it.
  The page polls (2 s) only a console it waits for, for at most 10 min and only in a visible tab. A page opened again
  while the Concierge still works picks the reply up.
  The log (last 50) stays in the browser.
- **Repo** (`/ops/work-mode/repo/<owner~name>?lane=`): its jobs with state, flags, open questions and last progress.
- **Job** (`/ops/work-mode/job/<id>`): state, step, a link to every PR, the priority of an open job, flags, questions with inline answer boxes, progress log,
  description and brief. An art-direction question shows one card per option: letter, note, image and Pick. It offers Submit (draft), Approve or Reject with a note (awaiting approval) and Cancel (until
  closed), and **Ask the console about this**. It refreshes every 10 s. A done job shows what the Taskmaster's last check
  tested, its fix jobs and the owner's open steps, read at load and every 2 minutes.
- **New job** (`/ops/work-mode/new?lane=`): a v3 draft through `POST /api/ops/coding`.
- **Dictation.** One hook, `src/components/work-mode/use-dictation.ts` (Web Speech, no dependency). The concierge
  chat panel uses it too. Every Work Mode text input has a mic button, hidden where the browser has no Web Speech.
  Esc stops it.

| Route | Hub call |
|---|---|
| `GET /api/ops/console/:lane?after=<seq>` | `GET /v1/consoles/:lane` and `GET /v1/consoles/:lane/messages` (`after`, else the latest) |
| `POST /api/ops/console/:lane/messages` `{text}` (1 to 20,000 chars) | `POST /v1/consoles/:lane/messages` |
| `POST /api/ops/concierge/messages` `{text}` | `POST /v1/consoles/concierge/messages`, owner only |
| `GET /api/ops/concierge/console?after=<seq>` | `GET /v1/consoles/concierge` and `GET /v1/consoles/concierge/messages` |
| `POST /api/ops/console/:lane/stop`, `/reset` | `POST /v1/consoles/:lane/stop`, `/reset` |
| `GET /api/ops/console/:lane/board` | `GET /v1/jobs`, grouped for the lane |
| `GET /api/ops/console/:lane/dashboard` | `GET /v1/jobs`: the lane's statistics, active repos and needs-you list |
| `GET /api/ops/board/timeline?lane=&project=&routine=1` | `GET /v1/jobs/closed?lane=&group=&failed=1`: one project's or repo's ended jobs |
| `GET /api/ops/console/jobs/:id` | `GET /v1/jobs/:id` |
| `POST /api/ops/console/jobs/:id/cancel` `{note?}` | `POST /v1/jobs/:id/cancel` |
| `GET /api/ops/console/jobs/:id/check` | `GET /v1/jobs/:id/check` |
| `GET /api/ops/checks?lane=` | `GET /v1/checks`, `/v1/owner-todos`, `/v1/settings`, `/v1/jobs/closed` |
| `POST /api/ops/owner-todos/:id/done`, `/dismiss` | `POST /v1/owner-todos/:id/done`, `/dismiss` |

Answers, submit, approve and reject use the existing routes above. Each route checks the session, every POST checks
the Origin, and the hub's error detail stays in the server log.

**End-to-end tests.** `npm run e2e` runs Playwright against `tests/e2e/mock-hub.mjs`. It covers switching the lane,
both lane dashboards, opening a job, answering a question, sending a console message, Ask the console and the phone
drawer, and the Checks page with its to-dos at both widths. It starts
a production build of the site (`next build`, `next start`) on port 3100 and the mock hub on 4010, with a fresh SQLite file under `data/e2e/`, signed in as the local
user. The mock hub starts with a branch repair, a credential request and a managed plan open (for the check-site copy) unless given
`--no-owner-steps`, as Playwright does. CI does not run it (no browsers there); run it locally after
`npx playwright install chromium`.
`SHOT=after npm run e2e -- screenshots` saves screenshots to `docs/screenshots/console-ui/`.

## Update all devices (hub contract v3.12)

The `/settings` page has a Devices card with **Update all devices**: `POST /api/ops/commands` asks the hub
(`POST /v1/commands {kind: "update", devices: "all"}`) for one update command per registered device; a device that
already has one pending or running keeps it. The card then lists the latest 10 commands (device, state, result status,
time), loaded in the browser through `GET /api/ops/commands`, so the page never waits on the hub; it shows "Couldn't
load recent updates." when the hub fails. Result text from the devices is not shown. With the hub not configured the
button is disabled with a notice. Each device's opsctl listener claims its command and runs its updater.

## Coding jobs (web-jobs, hub contract v3)

Built on `@ops-hub/client` (now 0.9.0). The site uses no model; the browser never calls the hub.

| Page | What it does |
|---|---|
| `/ops/jobs` | "New coding task" form (lane, repo, title, description) makes a v3 **draft** job (path "."). Board filters HELPMEE, Question, Stalled, Devops (a flag filter shows only jobs with that active flag; with none, HELPMEE jobs come first). The lane filter applies. |
| `/ops/jobs/:id` | State, flags, progress log (step x of y, issue and PR links, refreshed every 10 s), questions with who answered, and for a draft a **Submit to Qualifier** button. In `awaiting_approval`: the brief (Read aloud), the full handoff, agent, tier and reasoning, a note, Approve and Reject (reject needs a note). |
| `/ops/inbox` | A "Needs you" section first: jobs with an active HELPMEE flag, their reason, the open owner questions and an answer box. |

| Route | Hub call |
|---|---|
| `POST /api/ops/coding` | `POST /v1/jobs` with `flow: "v3"` |
| `POST /api/ops/jobs/:id/submit` | `POST /v1/jobs/:id/submit` |
| `POST /api/ops/jobs/:id/approve` `{note?}`, `/reject` `{note}` | `POST /v1/jobs/:id/approve`, `/reject` |
| `GET /api/ops/jobs/:id/chat?after=`, `POST /api/ops/jobs/:id/chat` `{text}` | `GET /v1/jobs/:id/chat`, `POST /v1/jobs/:id/chat` (v3.25: a PLAN job's Qualifier chat) |
| `POST /api/ops/jobs/:id/drive` `{drive}` | `POST /v1/jobs/:id/drive` (v3.25) |
| `POST /api/ops/questions/:id/answer` | `POST /v1/questions/:id/answer` (a person's answer clears the question or HELPMEE flag on the hub) |
| `POST /api/ops/speak` `{text}` | none: `POST <CONCIERGE_URL>/speak` |

**Speak shape (the concierge serves it).** `POST <CONCIERGE_URL>/speak` with `{text, speech_engine?}` (the engine saved
on `/ops/settings`) answers 200 with audio (`audio/*`). Any failure gives 503 `speech_unavailable`, and the Read aloud button
then uses the browser's `speechSynthesis`. pc-agents-more should match this shape or the browser voice is always used.

## Plan my week

- Input: open and in-progress hub tasks that have a `due_at` and an `estimate_min`, earliest deadline first. After
  them, one block of up to 90 minutes for each work-lane job in `ready`, `claimed`, `questions` or `running`.
- Chunks are at most 90 minutes. Each is followed by a 15-minute break, and none is shorter than 15 minutes (30 for a
  job block). No chunk ends after its task's due time. Minutes that do not fit are listed as "Not placed".
- Placement: the next 7 days, inside the working hours in the user's time zone (`user_settings.timezone`, DST-safe),
  never in a protected time, never over busy time, and at most the daily ceiling of scheduled work per local day.
- Busy time comes from timed events on the calendar's plan layer, which already leaves out declined, cancelled, noise
  and excluded calendars, plus the planner's own planned sessions. All-day events are not busy.
- Writes: only to the Planner calendar (the one the planner already writes to; see `docs/setup-google.md` section 11).
  Each event carries the private properties `opsScheduler=1` and `opsTaskId` or `opsJobId`, and never
  `plannerSessionId`. A run deletes only events with `opsScheduler=1` that start in the future, then creates the new
  ones. The planner's own pushed sessions, past or started blocks, and hand-made events are never touched. The
  planner's orphan sweep only acts on `plannerSessionId` events, so it never deletes scheduler events.
- A second press while a run is going gets 409. The local rows in `ops_blocks` are kept in step with the Google events,
  one at a time. If a run fails midway, the error says the plan was partly written, and the next run replaces
  whatever is there.
- Print-only mode: "Preview (writes nothing)" (`POST /api/ops/plan {"dryRun":true}`) returns the blocks without
  touching Google or the database.
- No model is used anywhere in this path. It does not go through the planner's plan runs or `claude -p`.

## Sign-in: no login on localhost

Since 2026-11-25 (owner's call) `http://localhost:3000` opens without Google login, as the one account
`LOCAL_USER_EMAIL` names (compose environment block; it must also be in `ALLOWED_EMAILS`). It applies only when
`APP_URL` and the request's Host are both loopback, so a tunnel hostname or the Access steps below get Google login
back. Anyone on the host can open the planner. Remove the variable to turn the login back on.

### Before local mode

The target is Google sign-in through Cloudflare Access for the whole site. Tonight sign-in stays as it is, the planner's
own Google OAuth, because:

- The owner decided the site is local only (published on `127.0.0.1:3000`, no Tailscale, no public hostname).
  An Access application needs a hostname on the Cloudflare tunnel, which goes against that decision (Access would
  still gate it).
- The planner has one origin, `APP_URL`. Google's login redirect and every Origin check use it. Moving it to a
  Cloudflare hostname would break sign-in on `localhost`, and Google would refuse the new redirect until the OAuth
  client lists it.

Owner steps for later, to put the planner behind Access (about 15 minutes; Cloudflare and Google dashboard only):

1. **Tunnel hostname.** DNS `golem.example.com` already points at the tunnel `my-tunnel`, which runs on this PC
   as the root `cloudflared` service. That tunnel is locally managed, so its ingress lives in
   `/etc/cloudflared/config.yml`. Add this rule before the final `http_status:404` rule:
   ```yaml
   - hostname: golem.example.com
     service: http://localhost:3000
   ```
   Then run `sudo systemctl restart cloudflared`.
2. **Access application.** The `ops web` application on `golem.example.com` (policy `ops-hub owner`, Google login)
   already exists. In Zero Trust → Access → Applications → `ops web`, copy the **Application Audience (AUD) Tag**.
   Keep this application separate from the `ops-hub` apps.
3. **Google OAuth client.** Google Cloud Console → APIs & Services → Credentials → the planner's OAuth client →
   Authorized redirect URIs. Add `https://golem.example.com/api/auth/google/callback`,
   `https://golem.example.com/api/integrations/google/callback` and
   `https://golem.example.com/api/documents/google/callback`. Keep the localhost ones. Then open the Picker API
   key (`GOOGLE_PICKER_API_KEY`, `docs/setup-google.md`) → Website restrictions → add `https://golem.example.com/*`,
   or Documents picking breaks. If the consent screen is published, add `example.com` under Authorized domains.
4. **Site settings.** In the planner's `.env`, set `APP_URL=https://golem.example.com`,
   `ACCESS_TEAM_DOMAIN=<team>.cloudflareaccess.com` and `ACCESS_AUD=<the AUD tag from step 2>`. `APP_URL` already
   defaults to `https://golem.example.com` in production. Without both `ACCESS_*` values the site logs a warning at
   start and refuses every request that is not local, so it never goes open by accident. Before the redeploy, back
   up the data volume and keep the rollback image (`docker tag <current image> planner-rollback`). Then rebuild and recreate the container:
   `sg docker -c "docker compose up -d --build --force-recreate"` from
   `/path/to/personal-planner`. The session cookie becomes `Secure`. Sign-in then works
   only through the new hostname, not `localhost:3000`. Existing sessions and localhost bookmarks stop working; sign in again.
5. **Check.** In a private window, `https://golem.example.com` should show the Access Google login first, then
   the planner's own login.
   Under Access the Access email is the planner sign-in: it finds the user with that email, or the one user with an
   active linked Google account of that email. If `/login` says no account uses your Access email, continue with
   Google as that same email.

Not built yet: checking the `Cf-Access-Jwt-Assertion` header inside the planner (defence in depth behind Access).
