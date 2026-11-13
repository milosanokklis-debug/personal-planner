# Calendar methodology research

Date: 2026-11-13.

We cloned two repos with depth 1 and studied them by reading only. Nothing in them was run, and no code was copied. Both are untrusted. Paths below are repo-relative to each clone. Claims were taken from a reader's notes. Five key ones were spot-checked by reading the files: wholesale replace in pace-ai, `first_gap` fixed-only, the `pace_owned` tag, the 410 recovery in zero-calendar, and the title field use in sync.

## zero-calendar

A Next.js app with a Convex backend. It syncs with Google Calendar both ways.

### Data model
- Tables: users, events, categories, invitations (`zero-calendar/convex/schema.ts`).
- Events hold userId, eventId, startMs, endMs, source and a free-form `data` field (`zero-calendar/convex/schema.ts`).
- There is no unique constraint. Uniqueness is only a convention in the upsert (`zero-calendar/convex/events.ts`).

### How the calendar is built (merge/diff)
- The read route runs a sync before it reads events (`zero-calendar/app/api/calendar/events/route.ts`).
- Pull is incremental. It uses a Google sync token, deletes cancelled events and upserts the rest without comparing them (`zero-calendar/lib/google-calendar.ts`).
- If Google answers 410, it deletes every local event with source "google" and syncs again (`zero-calendar/lib/google-calendar.ts`).
- Push sends every non-Google local event. It matches by source id, or by exact title plus start. The local id then becomes `google_<id>` (`zero-calendar/lib/calendar.ts`).
- Dedupe is by id only (`zero-calendar/lib/calendar.ts`).
- A Google watch channel and a webhook trigger an incremental sync. Renewal only happens on request (`zero-calendar/app/api/calendar/google/webhook/route.ts`).

### Conflict handling
- `checkForConflicts` is used only in the AI path and only checks one day (`zero-calendar/lib/calendar-utils.ts`).
- The AI create tool refuses to create on a conflict (`zero-calendar/app/api/ai/chat/route.ts`).
- Sync has no conflict detection. Google wins on pull. Local wins on push. The Google `updated` stamp is never compared (`zero-calendar/lib/google-calendar.ts`, `zero-calendar/lib/calendar.ts`).

### Editing model (user edits vs generated blocks)
- There is no locked or generated flag in the schema (`zero-calendar/convex/schema.ts`).
- Google events can be edited, and the edit is pushed back to Google (`zero-calendar/components/event-detail-panel.tsx`).
- Id churn on push breaks invitations. A partial PATCH spreads undefined fields (`zero-calendar/lib/calendar.ts`, `zero-calendar/convex/events.ts`).

### Incremental re-plan
- None. Only incremental sync exists (`zero-calendar/lib/google-calendar.ts`).

### AI usage
- Tools: getEvents, createEvent, updateEvent, deleteEvent, findEvents, findAvailableTimeSlots, checkForConflicts, suggestRescheduling (`zero-calendar/app/api/ai/chat/route.ts`, `zero-calendar/lib/ai-tools.ts`).
- The user id comes from server context, not from model input (`zero-calendar/app/api/ai/chat/route.ts`).
- The model acts directly. There is no approval step and no ask-user tool. The brakes are prompt text and the conflict refusal (`zero-calendar/lib/system-prompts.tsx`).
- `prepareStep` forces createEvent after a clean conflict check (`zero-calendar/app/api/ai/chat/route.ts`).
- Chat history lives in React state, capped at 20. Only events are persisted.

### Shortcomings
- An unawaited async converter sends an empty `{}` body (`zero-calendar/lib/calendar.ts`).
- Title plus start matching can merge two different events and lose data (`zero-calendar/lib/calendar.ts`).
- Tokens are stored in plaintext (`zero-calendar/convex/schema.ts`).
- Recurrence is not expanded. Import is broken.

## pace-ai

A personal assistant hub in Python with SQLite. The live entry point is `pace-ai/pace-core/python/hub.py`. It imports ai_context, google_calendar, linear, planning and store.

### Data model
- SQLite tables: commitments, proposals, activity, context_observations, messages, audit, settings, connections, reminders (`pace-ai/pace-core/python/store.py`).
- A commitment has kind "fixed" or "flexible" and a `pace_owned` flag. A proposal is open, kept or applied (`pace-ai/pace-core/python/store.py`).

### How the calendar is built (merge/diff)
- The sync route calls `google_calendar.list_today`, then `store.replace_commitments` (`pace-ai/pace-core/python/hub.py`).
- Replace deletes all rows and inserts again. There is no diff (`pace-ai/pace-core/python/store.py`).
- It reads the first page only, for about two days (`pace-ai/pace-core/python/google_calendar.py`).
- An event is "flexible" only if its private extended property `pace_owned` is "true". All else is "fixed" (`pace-ai/pace-core/python/google_calendar.py`).
- `engine.py`, `intent.py`, `calendar_sync.py` and `mcp_calendar_contract.py` are used only by `test_engine.py`. They are not wired in.

### Conflict handling
- `first_gap` skips only kind "fixed". It ignores Pace's own blocks (`pace-ai/pace-core/python/planning.py`).
- It searches 7 days, but the cache holds about 2 days. Apply does not re-check the slot (`pace-ai/pace-core/python/planning.py`, `pace-ai/pace-core/python/hub.py`).

### Editing model (user edits vs generated blocks)
- Generated blocks carry the `pace_owned` tag. `update_pace_block` refuses to touch untagged events (`pace-ai/pace-core/python/google_calendar.py`).
- The UI has no user edit path. A user edit to a Pace block is not detected and is overwritten. There is no lock and no etag.

### Incremental re-plan
- None live. `engine.consider` is not wired (`pace-ai/pace-core/python/engine.py`).

### AI usage
- `plan_task` proposes title, duration, date, period and rationale. Output is clamped and enum-checked (`pace-ai/pace-core/python/ai_context.py`).
- The model suggests only intent. Deterministic `first_gap` picks the slot. The user approves the proposal (`pace-ai/pace-core/python/planning.py`).
- The model never writes to the calendar and never asks questions live. The clarify questions in `intent.py` are unwired.
- `ai_context.analyse` classifies window titles.

### Shortcomings
- Auth is off by default. Secrets are stored in plaintext (`pace-ai/pace-core/python/store.py`).
- Apply can race. All-day events use naive datetimes (`pace-ai/pace-core/python/google_calendar.py`).
- The live code has no tests.

## Compared with ours

| Topic | zero-calendar | pace-ai | Golem Planner (ours) |
|---|---|---|---|
| Merge | Upsert by id, Google wins | Wipe and replace | Imports from Google, ICS, Canvas and academic calendars; planner reads them (`src/lib/planner/inputs.ts`) |
| Conflicts | None in sync | Fixed events only | Deterministic placement around events (`src/lib/planner/place/`) |
| Generated blocks | No flag | `pace_owned` tag | `planned_sessions` persisted by `src/lib/planner/apply.ts` |
| User edits | Edits pushed to Google | Overwritten | Goal: edits lock blocks, rest re-plans |
| Re-plan | None | None live | Goal: re-plan after an edit |
| AI | Acts directly | Proposes intent only | `src/lib/triage` classifies events and asks the user questions today |

## Ideas we adopt

1. Deterministic code picks the slot; AI gives intent only (pace-ai). Step 3: the AI resolver settles only conflicts the rules cannot, and its decisions are stored.
2. Clamp and enum-check all AI output (pace-ai). Step 3 (resolver output) and step 6 (assistant tools).
3. A flag that marks generated blocks (pace-ai `pace_owned`), extended with a lock for user edits. Step 5: a session edit API locks the block and re-plans the rest.
4. Treat the user id as server context, never model input (zero-calendar). Step 6.
5. Refuse or flag a create that conflicts (zero-calendar). Step 6: the assistant checks conflicts before it writes.
6. Drop the ask-user path and act, with the model given a clear tool set (zero-calendar has no ask tool). Step 2: no questions; keep notes instead. Step 6: act without asking, plus add_goal.
7. Show generated blocks and imported events differently, and let the user edit blocks directly. Step 8: editable calendar UI.
8. Only goals are needed to start, because the planner needs no seeded blocks. Step 4: no default routines. Step 7: goals-only onboarding.

## Ideas we reject

- Write-back to Google (zero-calendar push). Owner wants no write-back to source calendars.
- Push all local events (zero-calendar). Same reason; it also churns ids and breaks invitations.
- Wipe-and-replace sync (pace-ai, and zero-calendar 410 recovery). It loses edits and stored decisions. We diff by stable source id.
- Title plus start matching (zero-calendar). Two different events can merge and lose data.
- AI auto-delete without limits (zero-calendar). Brakes were only prompt text. Our AI may only settle conflicts, with stored decisions.
- Plaintext tokens and secrets (both repos).
- Asking clarifying questions (pace-ai `intent.py`). Owner wants no questions to the user.
- Overwriting user edits silently (pace-ai). User edits must lock.
- Search window longer than the cached window, and apply without a re-check (pace-ai). We re-check at apply.
