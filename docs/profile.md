# User profile (onboarding wizard)

The onboarding wizard collects an "About you" profile. It is stored per user in the `onboarding_profile` table and exported as `UserProfile` (`src/lib/profile/types.ts`, re-exported from `src/lib/profile/index.ts`). Every field is optional except `version`.

## UserProfile

Top level:

| Field | Type | Meaning |
|---|---|---|
| `version` | `1` | Schema version; always 1. |
| `status` | `"in_progress" \| "completed" \| "skipped"` | Wizard status. |
| `completedAt` | `string \| null` | ISO timestamp when completed; null or absent otherwise. |

`Day` is a string, three-letter lowercase (`"mon"` .. `"sun"`). `MealAnswer` is `{ time: string; minutes: number }` or `"dont_care"`.

### sleep

| Field | Type | Meaning |
|---|---|---|
| `wake` | `"HH:MM"` | Usual wake time (24h). |
| `bed` | `"HH:MM"` | Usual bedtime (24h). |

### shower

| Field | Type | Meaning |
|---|---|---|
| `minutes` | `number \| null` | Minutes a shower takes; null when skipped. |

### meals

| Field | Type | Meaning |
|---|---|---|
| `breakfast` | `MealAnswer` | Breakfast time and duration, or `"dont_care"`. |
| `lunch` | `MealAnswer` | Lunch time and duration, or `"dont_care"`. |
| `dinner` | `MealAnswer` | Dinner time and duration, or `"dont_care"`. |

### exercise

| Field | Type | Meaning |
|---|---|---|
| `perWeek` | `number \| null` | Sessions per week; null when skipped or given per day. |
| `perDay` | `number \| null` | Sessions per day; null when skipped or given per week. |
| `unit` | `"day" \| "week"` | Whether the user answered per day or per week; decides which of `perDay`/`perWeek` is used. |
| `minutes` | `number \| null` | Minutes per session; null when skipped. |
| `kind` | `string` | Free-text kind of exercise (for example "running"). |

### jobs (array)

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Job name. |
| `mode` | `"in_person" \| "remote" \| "hybrid"` | Where the work happens. |
| `days` | `Day[]` | Working days. |
| `start` | `"HH:MM"` | Shift start. |
| `end` | `"HH:MM"` | Shift end. |
| `commuteMin` | `number` | One-way commute in minutes, for in-person or hybrid jobs. |
| `schedule` | `"rigid" \| "async"` | Remote jobs: fixed hours or flexible. |
| `inPersonDays` | `Day[]` | Hybrid jobs: the days worked in person. |

### school

| Field | Type | Meaning |
|---|---|---|
| `enrolled` | `boolean` | Whether the user is currently enrolled. |
| `classes[].name` | `string` | Class name. |
| `classes[].days` | `Day[]` | Meeting days (optional). |
| `classes[].start` | `"HH:MM"` | Class start (optional). |
| `classes[].end` | `"HH:MM"` | Class end (optional). |

### hobbies (array)

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Hobby name. |
| `perWeek` | `number` | Times per week (optional; default 2 for hobbies, 1 for obligations). |
| `minutes` | `number` | Minutes per time (optional; default 60 for hobbies, 120 for obligations). |

### obligations (array)

Weekly obligations such as freelance or other work. Same fields as hobbies.

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Obligation name. |
| `perWeek` | `number` | Times per week (optional; default 2 for hobbies, 1 for obligations). |
| `minutes` | `number` | Minutes per time (optional; default 60 for hobbies, 120 for obligations). |

### goals (array)

A goal with a `deadline` and no `kind` is treated as `one_off`; a goal with no deadline is `long_term`, even if `kind` says `one_off`. Legacy `{name}` rows are read as `title`.

| Field | Type | Meaning |
|---|---|---|
| `title` | `string` | Goal title. |
| `kind` | `"long_term" \| "one_off"` | Ongoing ambition or one-off task. |
| `deadline` | `string` | Deadline, ISO date. |
| `estimateHours` | `number` | Estimated effort in hours. |
| `estimatedBy` | `"ai" \| "user" \| "default"` | Who produced the estimate. |

### calendars (array)

| Field | Type | Meaning |
|---|---|---|
| `calendarId` | `string` | Calendar id from the provider. |
| `purpose` | `"work" \| "school" \| "personal" \| "family" \| "other" \| "ignore"` | What the calendar represents; `"ignore"` excludes it. |
| `notes` | `string` | Free-text notes. |

## Functions (`src/lib/profile/index.ts`)

All take the `Db` handle and a `userId`.

| Function | Use |
|---|---|
| `getUserProfile(db, userId)` | Returns the `UserProfile`, or `null` when the user has no row. Answers that are not valid JSON (or not an object) read as empty, so you still get `{ version: 1, status, completedAt }`. `status` and `completedAt` always come from the row, not the answers. Objects keyed by integers are turned into arrays. |
| `getOnboardingState(db, userId)` | `{ started, status, currentStep }`; `{ started: false, status: null, currentStep: null }` with no row. |
| `saveAnswer(db, userId, questionId, value, nextStep)` | Saves one answer at a dotted path (for example `"sleep.wake"`, `"jobs.0.name"`) and sets the current step. Throws on empty keys, `__proto__`, `constructor`, `prototype`, or an array index past the end (only append is allowed). |
| `setOnboardingStatus(db, userId, status)` | Sets the status. `completed_at` is set to now only for `completed`, otherwise cleared. |
| `resetForRedo(db, userId, firstStep)` | Back to `in_progress`, clears `completedAt`, sets the current step, keeps answers so the wizard can prefill. |
| `getWizardGoalIds(db, userId)` / `setWizardGoalIds(db, userId, ids)` | Read and write the map of wizard answer key to goal id (see below). |

## Status and first sign-in

`needsOnboarding(db, userId)` (`src/lib/onboarding/gate.ts`) is true unless the status is `completed` or `skipped`.

| Status | Meaning | Redirected to the wizard? |
|---|---|---|
| (no row) | Wizard never started. | Yes |
| `in_progress` | Started, not finished. | Yes |
| `completed` | Finished; answers applied. | No |
| `skipped` | User chose to skip. | No |

## Applying answers (`applyOnboarding`, `src/lib/onboarding/apply.ts`)

`applyOnboarding(db, userId)` writes the saved answers into the planner profile, goals and calendars, and returns `{ profile, goalIds, estimates }`. It can be run again safely (redo).

### Planner profile (`setProfile`)

Only fields that were answered are patched; other planner settings stay as they are.

- Sleep: needs both `bed` and `wake`; becomes `sleep.start = bed`, `sleep.end = wake`.
- Meals: `{ time, minutes }` becomes a window from one hour before `time` to one hour after the meal ends, with `minMin = minutes`. `"dont_care"` resets that meal to the default routine.
- Shower: `minutes` becomes a 06:00-22:00 window with `minMin = minutes`. A shower answer without minutes (skipped) resets to the default.
- Exercise: with `minutes`, a `workout` routine 06:00-21:00 with `minMin = minutes`. `perWeek` follows `unit`: `day` uses `perDay * 7` (capped at 14), `week` uses `perWeek`; with no `unit`, `perWeek` wins, then `perDay * 7`. Without `minutes` the default workout routine is used. `kind` is not applied.
- `dont_care` and skipped answers keep the defaults (for example breakfast 07:00-09:30, workout 3 per week).

### Goals

Each wizard answer maps to one goal row, keyed `job:<index>`, `hobby:<name>`, `obligation:<name>` or `goal:<title>`. Only goal answers with a valid `GoalInput` are written.

| Answer | Goal kind | Details |
|---|---|---|
| job | `job` | One `shift` constraint. `days` map to numbers Mon=0 .. Sun=6 (unknown names dropped). `from`/`to` are `start`/`end` widened by the one-way `commuteMin` on each side (clamped to 00:00-23:59). Remote jobs get no commute. A hybrid job widens the shift by the commute only on `inPersonDays` (other days keep the plain shift as a second `shift` constraint). A remote job with `schedule: "async"` gets no shift; its weekly hours go in `notes`. A rigid remote job keeps its shift. A note records the commute when it is non-zero. |
| school class | `other` | Title `Class: <name>`, one `shift` constraint on the class `days`, `start`, `end`. A class missing days or times still becomes a goal, with no shift and notes "times not set". Keyed `class:<index>:<name>`; idempotent like jobs. |
| hobby | `personal` | `frequency` `"<perWeek>x/week"`, `duration_min` = minutes; missing values default to 2x/week, 60 min. |
| obligation | `work` | Same as hobby; defaults 1x/week, 120 min. |
| goal, `long_term` | `personal` | Sessions per week from the estimate (1-14); `"weekly"` for 1, else `"Nx/week"`; `duration_min` = session minutes. |
| goal, `one_off` | `homework` | `deadline` as given; sessions per week and minutes sized so the sessions before the deadline cover the estimated hours (14 days assumed with no deadline; at most 14 per week, 5-720 minutes); the estimate rationale goes in `notes`. |

Estimates: `estimateGoals` asks the AI for each goal, except goals the user estimated themselves (`estimatedBy: "user"` with hours above 0). When the AI gives no estimate, a deterministic `fallbackEstimate` is used and `estimatedBy` is `"default"`. The resulting `estimateHours` and `estimatedBy` are saved back into the `goals` answer. A user estimate keeps its hours; the session shape comes from the fallback.

Redo and ids:

- Goal ids are stored in `onboarding_profile.goal_ids` (`getWizardGoalIds`). On re-run, a known key updates its existing goal; a new key creates one.
- A goal whose key is no longer in the answers is set inactive (`active: 0`), not deleted. Goals the wizard did not create are never touched.
- If an answer is invalid now but already has a goal, that goal is kept active unchanged.

### Calendars

A calendar with `purpose: "ignore"` is set `included=0` and its `sync_token` cleared. Other purposes and `notes` are stored in the profile only; apply does nothing with them.

Not applied by `applyOnboarding`: `exercise.kind`.

Skipping: every question except review can be skipped; a skip saves `null` and apply keeps the defaults for it.

## Screenshots

`docs/screenshots/onboarding-wizard/` holds wizard screenshots, each in `-desktop.png` and `-phone.png`:

- `sleep-wake`
- `jobs-mode`
- `calendars`
- `review`
