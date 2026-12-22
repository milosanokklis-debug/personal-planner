# web-full: the full ops website

web-full builds on [ops-web](ops-web.md). The planner is the owner's only notification surface this round: there is
no phone app and no push. It talks to the hub through contract v2 (`/v1`, client `@ops-hub/client` 0.2.0). The site
uses no model and never calls the Claude API. Only the server talks to the hub or the concierge, never the browser.

## Pages

| Page | What it does |
|---|---|
| `/ops/inbox` (Inbox) | The hub's notifications from the last 7 days, newest first: summaries, check-ins, progress prompts, warnings and proposals. Progress items have Done, Partly (minutes left) and Not started. Proposal items have Approve and Reject. One-tap link URLs are never shown. |
| `/ops/chat` (Concierge) | A chat with the PC's concierge. Dictation uses the browser's speech recognition. Quick-answer buttons (Today, Next, Due) come from the hub and work while the PC is off. Messages are stored first and wait in an outbox while the concierge is unreachable. |
| `/ops/approvals` (Approvals) | Pending calendar proposals (for example email invites). Approve puts the event on the Planner calendar once; Reject only records the decision. |
| `/ops/schedule` (Work plan) | Plan my week, the schedule goals (working hours, protected time, hours per course per week, sleep, latest block time) with a report of each course goal, and the estimates table (first estimate, actual minutes, per-course multiplier). |
| `/ops/activity` (Activity) | The hub's event log, newest first, 100 per page, with an Older link and a type filter. Device actors show the device name. |
| `/ops/settings` (Ops settings) | Summary and check-in times, quiet hours, the warning thresholds, and the speech engine. |
| `/calendar`, `/ops/tasks`, `/ops/jobs` | `?lane=work` or `?lane=personal` filters ops items by lane. Job blocks are work; task and course blocks are personal. Other calendar events always show. |

## Routes

Every route checks the session. Every state-changing route also checks the Origin. Hub failures answer as in ops-web
(503 `hub_unavailable`, `hub_not_configured`, `hub_unauthorized`; other hub errors pass through or become 502).

| Route | Hub or other call |
|---|---|
| `GET /api/ops/inbox` | `GET /v1/notifications?since=<7 days ago>` |
| `POST /api/ops/inbox/progress` `{task_id, answer: done/partly/not_started, minutes_left?}` | `POST /v1/tasks/:id/progress` |
| `GET /api/ops/proposals` | `GET /v1/proposals?state=pending` |
| `POST /api/ops/proposals/:id/decide` `{decision: approve/reject}` | `POST /v1/proposals/:id/decide`; on approve, one event on the Planner calendar (found again by the private property `opsProposalId`, so it is never made twice). 200 `applied: "pending"` when the calendar write failed: the minute loop retries it. |
| `GET, POST /api/ops/chat` `{id, text}` | `POST <CONCIERGE_URL>/message` (below). 200 when the concierge answered, 202 when queued, 409 when the id belongs to another user. |
| `GET /api/ops/quick/:which` (today, next, due) | `GET /v1/quick/:which` |
| `GET, PUT /api/ops/settings` | `GET /v1/settings`, `PUT /v1/settings` with only the fields the page edits. The speech engine is stored locally. 400 `{error: "invalid", field}` for a bad value. |
| `GET /api/ops/activity?before=&type=` | `GET /v1/events` (`since` 7 days ago for the first page, `since=before-101` after) and `GET /v1/devices` |
| `POST /api/ops/replan` | None from the browser: the hub's optional signed replan push (below). |
| `GET /api/ops/job-attachments?job=<id>` | None: the files the concierge gave a hub job, `[{id, name, mime, size, sha256}]`, for the opsctl listener (below). |
| `GET /api/ops/job-attachments/<attachment id>?job=<id>` | None: that file's bytes (forced download, `nosniff`, sandbox CSP); 404 unless it is linked to that job. |
| `POST, PUT /api/ops/job-attachments?job=<id>&lane=<lane>`, `POST, PUT /api/ops/console-attachments?lane=<lane>` | `GET /v1/jobs/<id>` for a job (its lane). An agent's images for its own reply (below). |

## Background loops

`src/instrumentation.ts` starts a minute ticker (`src/lib/ops/tick.ts`) in the server process. The loops act for the
owner: the `LOCAL_USER_EMAIL` account, else the only user. With several users and no `LOCAL_USER_EMAIL` they skip.

- **Replan.** `GET /v1/events?type=replan.requested&since=<cursor>`. The first run only stores the cursor. Each request
  replans once, with the fewest moves: blocks that clash with busy time move in place, surplus is trimmed from the
  latest block, and a shortfall is placed in the rest of today first, then the week. Then the schedule is pushed
  with `PUT /v1/schedule`.
- **Actuals.** The minutes of blocks that already started are recorded per task. A course's multiplier is its done tasks'
  total actual minutes over their total first estimate (kept within 0.5 to 3; 1 with no done task), and the scheduler applies it to new estimates.
- **Proposals.** Approved proposals from the last 7 days that are not on the calendar yet are applied.
- **Chat.** The outbox is delivered oldest first. An unreachable or busy concierge (network error, timeout, 5xx,
  408, 409, 425, 429) keeps every message queued however long the PC is off. A refused token (3xx, 401, 403) or a
  garbled reply is retried 60 times, then the message is marked failed so the next one can go. Another 4xx fails the
  message at once.

Local tables (migrations `ops-0002` to `ops-0008`): `ops_blocks` (rebuilt to allow kind `course`),
`ops_task_estimates`, `ops_state`, `ops_replan_seen`, `ops_applied_proposals`, `ops_chat_messages`,
`ops_attachments`, `ops_attachment_jobs`.

## Concierge message shape

Contract v2 has no concierge route. The route is the one the concierge in ops-pc-agents serves (`src/concierge/server.ts`): `/message`, with no `/v1` prefix. It ignores `source` and `speech_engine`; the speech engine is the one set on the PC (`ops-pc speech engine`).

- `POST <CONCIERGE_URL>/message`, JSON `{conversation_id, message_id, text, source: "web", speech_engine?, attachments?}`.
- `conversation_id` must match `/^[A-Za-z0-9_-]{1,64}$/` on the concierge. Work Mode stores `work:<owner>/<repo>` and sends
  a mapped id (a readable slug plus a sha256 prefix, `conciergeConversationId`); ids that already fit go unchanged.
- `attachments: [{id, name, mime, size, data?}]` are the message's files, read at send time (so a queued retry has them).
  `data` is the base64 bytes, for images only (png, jpeg, gif, webp): at most 4 per message and 20 MB in all; other
  files, and images over the cap, go as metadata. The `[Attachments: …]` note stays in `text`.
- `conversation_id` is the user's current conversation: `"owner"` until they press Clear chat, then a new `owner-<time>-<random>` id kept in `ops_state` (`chat_conversation`). `POST /api/ops/chat/clear` makes the new id, so the concierge on the PC starts with no old context. Old rows are archived (kept, filtered out of the panel and GET), never deleted; queued rows still deliver under the id they were stored with. Hub jobs and questions are untouched. A job waiting for "yes" must be asked for again.
- The panel shows the newest 6 messages behind a "Show earlier (n)" toggle (state in `sessionStorage`), and clamps messages over about 12 lines with "Show more".
- Headers `CF-Access-Client-Id` and `CF-Access-Client-Secret` from `CONCIERGE_ACCESS_CLIENT_ID` and `_SECRET`.
- Work Mode threads add `lane` (`"work"` or `"personal"`) to the body; the owner chat sends none. A work thread goes to
  `WORK_CONCIERGE_URL` with its own `WORK_CONCIERGE_ACCESS_*` headers when that URL is set and valid, otherwise to
  `CONCIERGE_URL`. Personal threads, chat and speak always use `CONCIERGE_URL`.
- `message_id` is the browser's id for the message. A retry sends the same id, and the concierge returns the stored reply for a repeated id without running again.
- Answer 200 `{reply: string, attach?: [{attachment_id, job_id}]}`. Redirects are never followed. The timeout is 60 s.
- `attach` means the concierge gave a hub job one of the owner's files (create_job attachments or attach_file). Each
  entry is recorded in `ops_attachment_jobs` (insert-or-ignore) only when the file is the owner's, was sent in this
  chat and the job id is a plain id; anything else is ignored. The hub never gets the file.

## Job attachments for the listener

The opsctl listener fetches a job's files before its qualifier or builder starts:
`GET /api/ops/job-attachments?job=<id>`, then each file at `/api/ops/job-attachments/<attachment id>?job=<id>`.
These routes, their `console-attachments` twins and the uploads below, and no other, accept a Cloudflare Access **service token**: the JWT must verify as usual, carry no
email and an empty `sub`, and its `common_name` (the token's Client ID, per Cloudflare's application-token docs) must
be in `ACCESS_SERVICE_CLIENT_IDS`. The signed-in owner may use the `GET` routes too. With Access or the allowlist unset, service
tokens are refused. ops-controller's setup creates the token (`opsctl-planner`), attaches it to this site's Access
application and adds its client id to `ACCESS_SERVICE_CLIENT_IDS`.

Lane rule: a service token must name its lane (`&lane=work|personal|hub`) on these routes; the job's lane comes from
the hub, and a lane that is not the job's, an unknown job or a hub error is a 404. Set
`ACCESS_SERVICE_CLIENT_LANES` (`<client id>=<lane>[|<lane>],...`) to bind a client id to its lanes; a bound client
naming another lane gets a 404. An unbound client id may use any lane it names, so one token shared by every device
can still ask for any lane until it is bound: give each device its own token and bind it. Deploy ops-controller
(which sends `lane`) before this site version, since the site now refuses a service request without a lane.
- `speech_engine` is `kokoro` (self-hosted) or `hosted`. It is sent only when the owner picked one.

## Images from an agent

`opsctl console attach` and `opsctl job attach` show the owner an image in a chat, in three steps:
1. `POST` multipart `{file, caption?}` to `/api/ops/console-attachments?lane=<lane>` or
   `/api/ops/job-attachments?job=<id>&lane=<lane>` answers `{id}`. The bytes decide the type: PNG, JPEG or WebP (else
   415), at most 5 MB (413), 100 images per lane console or job in 24 hours (429), a caption of at most 300 characters.
2. opsctl posts a normal hub message or progress entry whose last lines are `[image:<id>]`, one per image.
3. `PUT {ids}` to the same address confirms them, all or nothing. An image never confirmed is swept after a day, like an
   owner upload that was never sent.

Only a service token may call these, never a signed-in browser, under the lane rule above. An unbound token may name
any lane, so bind each device's token with `ACCESS_SERVICE_CLIENT_LANES`. The site shows an image only in the console or
job it was uploaded for, and serves its bytes to the signed-in owner only (`/api/attachments/<id>`). The files live in
`ops_attachments` with the owner's, but are never sent as an owner upload nor listed by the `GET` routes.

## Sign-in: Cloudflare Access

The public address is `https://golem.example.com`, behind Cloudflare Access (owner, 2026-11-25). On this PC `http://localhost:3000` keeps working without Access (see [ops-web.md](ops-web.md)). The owner steps below turn the public address on.

With `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` set, every request that is not local mode must carry a valid
`Cf-Access-Jwt-Assertion`, or it gets 403 and no session is made. The JWT must be RS256 and signed by a key from
`https://<team>/cdn-cgi/access/certs`. Its `aud` must hold `ACCESS_AUD`, its `iss` must be `https://<team>`, it
must be inside `exp`/`nbf`, and its email must be in `ALLOWED_EMAILS` and belong to a user row. Pages are checked
in `src/proxy.ts`, APIs in `requireApiUser`, and the Google sign-in routes check it themselves. A request carrying
Cloudflare's headers (`cf-connecting-ip`, `cf-ray`, the JWT) never gets local mode, even when the tunnel sends
`Host: localhost`. With the two variables unset in production, the site logs a warning at start and refuses every request that is not local; outside production (dev, tests) nothing changes.

## Settings (the planner's `.env`)

The owner puts these in the planner's `.env`. Agents never read or write that file.

| Variable | Needed for | Value |
|---|---|---|
| `ACCESS_TEAM_DOMAIN` | Access sign-in | The team domain, e.g. `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | Access sign-in | The Access application's Audience (AUD) tag |
| `CONCIERGE_URL` | Chat | `https://concierge.<domain>` (http is allowed only for localhost) |
| `CONCIERGE_ACCESS_CLIENT_ID`, `CONCIERGE_ACCESS_CLIENT_SECRET` | Chat | The Access service token for the concierge application |
| `WORK_CONCIERGE_URL` | Work Mode, work lane (optional) | A separate concierge for work threads (same https or localhost rule). Unset or invalid: work threads use `CONCIERGE_URL` with `lane: "work"` in the body |
| `WORK_CONCIERGE_ACCESS_CLIENT_ID`, `WORK_CONCIERGE_ACCESS_CLIENT_SECRET` | Work Mode, work lane (optional) | The Access service token for the work concierge. The default `CONCIERGE_ACCESS_*` token is never sent to `WORK_CONCIERGE_URL` |
| `ACCESS_SERVICE_CLIENT_IDS` | Job attachments for the listener | Comma list of Access service-token client ids (`<id>.access`) allowed on `/api/ops/job-attachments` and `/api/ops/console-attachments` only (read the owner's files, upload an agent's images); set by ops-controller's setup |
| `ACCESS_SERVICE_CLIENT_LANES` | Lane binding of those tokens (optional) | `<client id>=<lane>[\|<lane>],...`; a bound client may only name its lanes on the machine routes; unbound: any lane it names |
| `REPLAN_SECRET` | Optional replan push | The same value as the hub Worker's `REPLAN_SECRET` |
| `LOCAL_USER_EMAIL` | The loops' owner | Already set for local mode |

Without `CONCIERGE_URL`, the chat page says the concierge is not configured, and messages still queue.

## Owner steps (blockers)

Agents cannot do these: they need the Cloudflare dashboard or secrets.

1. **Public site at https://golem.example.com (Access required).** The DNS record and the Access application
   `ops web` (policy `ops-hub owner`) already exist.
   - Add the ingress rule to `/etc/cloudflared/config.yml`, before the final `http_status:404` rule:
     `- hostname: golem.example.com` then `service: http://localhost:3000`. Run `sudo systemctl restart cloudflared`.
   - In Zero Trust → Access → Applications → `ops web`, copy the **Application Audience (AUD) Tag**.
   - In `.env`, set `ACCESS_TEAM_DOMAIN=<team>.cloudflareaccess.com` and `ACCESS_AUD=<AUD tag>`. `APP_URL` defaults to
     `https://golem.example.com` in production; set it explicitly as well. State-changing requests must come from
     `APP_URL`'s origin. With either `ACCESS_*` value missing, the site logs a warning at start and refuses every
     request that is not local (localhost without Cloudflare headers).
   - With a public `APP_URL`, local mode is off, so use the site through `golem.example.com`. Add the Google OAuth
     redirect `https://golem.example.com/api/auth/google/callback` in the Google Cloud console if Google sign-in is still wanted.
   - Back up the data volume and keep the rollback image (`docker tag <current image> planner-rollback`) first, then rebuild and recreate the container.
2. **Concierge token.** pc-agents-more puts the concierge behind Access at `concierge.<domain>`. In Zero Trust, go to
   Access, then Service Auth, then Create Service Token, named `planner-concierge`. Add a policy with action Service
   Auth that includes that token to the concierge application. Put `CONCIERGE_URL`, `CONCIERGE_ACCESS_CLIENT_ID` and
   `CONCIERGE_ACCESS_CLIENT_SECRET` in `.env`. The site calls the hub with the existing `ops-hub-smoke` token
   (`OPS_HUB_ACCESS_CLIENT_*`, see ops-web.md), and the concierge only with `planner-concierge`.
3. **Speech engine.** Hub Settings has no speech field, so the planner sends `speech_engine` with each chat message.
   The concierge must read it, or ignore it. Pick the engine on `/ops/settings`.
4. **Replan push (optional; needs step 1, the tunnel).** The poller is the main path and needs nothing.
   - For pushes instead of a minute's delay: set `REPLAN_SECRET` on the hub Worker and in the planner's `.env`.
   - Set the hub setting `replan_url` to `https://golem.example.com/api/ops/replan` (it must be https).
   - Add an Access policy with action Bypass for the path `/api/ops/replan` on the `ops web` application. The route
     checks the `X-Ops-Hub-Signature-256` HMAC itself.
