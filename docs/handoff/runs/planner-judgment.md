# Run: planner-judgment — decide what matters, ask about the rest, email-based to-dos, a growing user profile

Brief: docs/handoff/planner-judgment.md (canonical: issue #18, same text) plus inbox SCOPE+ entries, and the owner's scheduling spec (copied to docs/scheduling-spec.md in step 1), which OVERRIDES the brief where they differ. Branch: sup-planner-judgment. Mode: pr. Base: origin/main at 4d3b64d (includes #20 calendar and #22 agent isolation).
Pre-flight: Basic Memory ok; orchestrator probe: coder spawned, reviewer spawned; gh auth ok; ls-remote ok. No CONTROLLER given: questions go to the questions file only.

## Findings (survey, read-only)
- Planner today (src/lib/planner/index.ts): change-hash gate → optional weekly copy → loadContext (context.ts) → runClaude (Sonnet proposes add/move/drop, `applyPlan` validates with `movable()`/`fits()`) → on failure `planDeterministic` (goal-frequency based, no EDF/chunks/routines/overflow) → writePlannedSessions to Google.
- Agent CLI (src/lib/agent/cli/index.ts): hermetic spawn = `isolationArgs` (cli:252-258) + `childEnv` (cli:262) + tmp cwd + 240 s timeout; model hard-coded sonnet; inline prompts INSTRUCTIONS/AGENTS. No instruction-file loader, no src/lib/agent/instructions/. Tests drive tests/fixtures/planner/fake-claude.mjs via PLANNER_CLAUDE_BIN + FAKE_CLAUDE_FIXTURE/MODE/ENVELOPE and *_ARGS_FILE recorders.
- Gaps on main (inbox SCOPE+): only subject/sender/received_at of email_items reach the prompt (snippet, `extracted` unused); `freeSlots` ignores academic periods (slots.ts:15 declared, unused); weekly.ts:133 inserts copies with locked=0, source='deterministic' (drops flags); apply.ts:156 hard-codes America/New_York.
- DB: all core tables in core-0001-init.sql; migrations sorted lexically (auth-* special-cased), so `judgment-0001-*` runs after core/auth/goals and before planner/sync: it may only depend on core tables. CHECK constraints (planned_sessions.source, memories.kind, goals.kind) need table rebuilds to extend: avoid; use new columns/tables. No questions, rules, profile, priorities or task-log tables exist.
- Nav: static NAV_ITEMS in src/components/shell/nav-items.ts; no badge mechanism. Scheduler: croner 06/12/18 ET → runForUser (sync then planner).
- scripts/verify.sh has no `--only`/`--list` (it ignores args): step checks use `npm run typecheck && npm run lint && npx vitest run <files>`; full scripts/verify.sh at batch merges and Finish.

## Decided
- D1 The spec wins. Pipeline per run: Extract (Sonnet agent: classify, estimate, split) → Place (plain code, deterministic) → Validate (plain code: no overlaps, every task before its deadline, routines present, free block after each task block) → Review (Sonnet reviewer, judgment checklist only). The LLM never places blocks. The old add/move/drop agent path and `planDeterministic` are replaced by the placement engine (fallback = same engine with rule-based classification when the extractor fails).
- D2 Six categories (spec table): fixed (fixed time, not droppable), soft (fixed time, droppable with warning), routine (window + min duration, shrink never drop), task (before deadline, not droppable), project (weekly minimum, deferrable), free (protected minimum). Triage maps essential→fixed, optional→soft (kept only when it fits goals/priorities/profile), noise→hidden, ask→"confirm this" inbox and treated as tentative soft (space kept, never blocks planning). Email/Canvas to-dos are tasks; maintenance to-dos are low-priority tasks; Google-Docs goals and scholarships are projects; goals map: kind gym/personal with frequency → routine (window from preferred_times), homework → task, goals with a deadline > 14 days away → project, job/work → fixed when they have fixed times, else task.
- D3 Storage — one migration src/lib/db/migrations/judgment-0001-judgment.sql (core tables only): `event_triage` (user_id, event_id UNIQUE per user, class CHECK essential|optional|noise|ask, reason, confidence REAL, content_hash, answered INT, kept INT, updated_at); `questions` (id, user_id, kind CHECK event|email|estimate|overflow|commitment|other, ref_type, ref_id, prompt, options JSON, status CHECK open|answered|dismissed, answer, answer_text, affected_dates JSON, created_at, answered_at; UNIQUE open question per (user_id, kind, ref_type, ref_id)); `triage_rules` (id, user_id, calendar_id NULL, title_norm NULL, sender NULL, class, origin CHECK answer|user, created_at); `user_profile` (user_id PK, data JSON, updated_at); `priorities` (id, user_id, name, area, weight 1-5, rank, notes); `task_log` (id, user_id, todo_id, kind, estimate_min, actual_min, created_at). `todos` ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' (manual|email|canvas|maintenance|agent), source_ref TEXT, due_at TEXT, estimate_min INTEGER, area TEXT; unique index (user_id, source, source_ref) WHERE source_ref IS NOT NULL. `planned_sessions` ADD COLUMN category TEXT (fixed|soft|routine|task|project|free), todo_id INTEGER. Engine sessions keep source='deterministic' (no CHECK rebuild). Index memories(user_id, status) for badge counts.
- D4 Incremental extraction: an event goes to the extractor only when new or its content hash (title, start, end, location, status, calendar, organizer/response) changed vs event_triage; answered events are never re-sent unless the hash changed materially (time/title/status). Emails since the last run (subject, sender, snippet, `extracted`), Canvas assignments without a todo, profile, priorities, triage rules, active memories, academic periods and estimate ratios go in the context. At most 150 events and 100 emails per call; the rest roll to the next run. Triage rules apply first in code; matched events skip the LLM.
- D5 Confidence: an extractor `essential` below 0.6 confidence, or any fixed commitment inferred from an email, becomes `ask` with a "confirm this" question (spec: confirm before treating as immovable).
- D6 Rule-based fallback classifier (extractor failed/invalid): rules first; declined/cancelled/transparent/OOO/others' holds/cross-calendar duplicates → noise; kind class/work/exam, events the user organises or accepted, deadlines → essential; everything else → ask (confidence 0.3). Email to-dos fall back to the existing regex `extracted` candidates.
- D7 Routine defaults (profile overrides): sleep from boundaries (min 7 h), breakfast 07:00–09:30 ≥15, lunch 11:30–14:00 ≥30, dinner 17:30–20:30 ≥30, shower 06:30–09:30 ≥15, workout from gym goals (window from preferred_times, default 06:00–21:00, ≥45, goal frequency). Travel buffer: 15 min between consecutive fixed/soft items with different non-empty locations, else the boundaries buffer.
- D8 Tasks: earliest deadline first, ties by priority then Priorities-page rank; chunks 45–90 min; target end = deadline − 1 day (fall back to the deadline itself if that fails); each task block followed by a free block of 15 min per hour (rounded up to 5, min 10). Estimates scaled by the learned ratio for that task kind (median actual/estimate from task_log, clamped 0.5–2.0, needs ≥3 samples). Energy: profile best_hours (default 09:00–12:00) get priority ≥2 tasks first; maintenance tasks go outside best hours (low-energy gaps).
- D9 Projects: weekly minimum 120 min (profile/priority overrides), ×1.5 when deadline ≤ 30 days, ×2 when ≤ 21 days, become tasks when ≤ 14 days. Free: remaining time labelled wellbeing/social; daily floor default 60 min; warning when a day is below it.
- D10 Overflow cut order exactly as spec: free above floor → project time above weekly minimum → routines down to minimums → soft commitments only after an `overflow` question is answered (until then they stay, flagged). If tasks still do not fit: a warning + question naming each deadline at risk; never an impossible schedule (validator rejects overlaps).
- D11 Rescheduling: anything starting in the next 3 h, plus sessions locked or moved by the user, is frozen; only the rest is re-placed. Answering a question replans only its `affected_dates`. Weekly copy (weatherman): copy last week's fixed commitments and work blocks first, preserving `locked` and `source`, then run placement for the rest.
- D12 Academic periods: in the extractor and reviewer context; placement: on holiday/break days school-area tasks are not placed unless their deadline is ≤ 2 days away; during finals, project minimums are suspended; existing restricted-kind rules stay.
- D13 Priorities page (inbox SCOPE+): user ranks areas (school, job, health, scholarships, social, custom) with weight 1–5 and notes. Rank orders items within a category and decides which optional events are kept; it never moves an item across categories or changes the overflow order.
- D14 Instruction files (inbox SCOPE+): src/lib/agent/instructions/extractor.md and reviewer.md, written from docs/scheduling-spec.md (category tests, examples, output contract; reviewer checklist: was this email really a task? is the estimate plausible? is a fixed commitment really fixed? does each day look humane — meals, sleep, free time? any deadline at risk?). A loader reads them from disk on every run (no cache); a missing/empty file fails the agent call (→ fallback) with a clear warning. Test included. `isolationArgs`, `childEnv`, tmp cwd and timeout stay byte-for-byte; new runners reuse them.
- D15 Models: extractor and reviewer Sonnet (spec overrides the brief's Haiku-for-email); explainer stays Haiku.
- D16 Reviewer output can only add warnings and questions (kinds estimate/commitment/email/other); it never edits placement. Reviewer failure = run continues with a warning.
- D17 Questions UX: answers Required / Optional / Skip / Skip all like this + free text. Required → class essential, answered=1; Optional → optional, answered=1; Skip → noise, answered=1; Skip all like this → triage_rule (calendar_id + normalized title, or sender for email) + noise; free text → active `preference` memory. Then replan affected dates.
- D18 Maintenance to-dos: rule-based, ≤ 3 per ISO week, one per rule key per week: "Clean out old emails (N promo-like messages older than 30 days in <account>)" (promo-like = noreply/newsletter/unsubscribe heuristics on sender/snippet), "Unsubscribe from your top 3 bulk senders" (by volume of promo-like mail), "Review this week's calendar" (Sunday/Monday), "Back up/organise files" (monthly). Gmail stays read-only: suggest, never modify.
- D19 Calendar layers: default "My plan" = planned sessions + essential + kept optional + ask (dashed, "tentative"); `?layer=all` shows every event greyed by class. Event detail shows class + reason and buttons Always required / Skip this / Skip all like this (same API as questions).
- D20 Profile: structured JSON (school, program, courses, job/shifts, sleep/wake, commute, energy/best_hours, routines overrides, free-time floor, recurring commitments, learned preferences) shown and edited on the Memory page; learned preferences come from answers and accepted/rejected/moved sessions (existing recordSessionDecision memories). Profile + relevant memories feed extractor and reviewer; prefer the profile over guessing.
- D21 Estimate learning: when a task todo with estimate_min is marked done, log actual = minutes of its done linked sessions, or `actual_min` from the PATCH body when given.
- D22 Timezone from boundaries tz (default America/New_York); fix the hard-coded tz in apply.ts while there. Screenshots via a seeded throwaway DB (pattern of tests/fixtures/calendar-seed.ts), stored in docs/screenshots/planner-judgment/.
- D23 No controller: no question needed one; everything above follows from the spec, brief, inbox and code. get_usage available.

## Limits
- Owns (brief + inbox): src/lib/planner/**, src/lib/memory/**, src/lib/agent/**, src/lib/triage/**, src/lib/todos/**, src/app/(app)/memory/**, src/app/(app)/questions/**, src/app/(app)/priorities/**, src/app/api/planner/**, src/app/api/questions/**, src/app/api/priorities/**, src/app/api/todos/** (estimate actual_min), src/components/questions/**, src/lib/db/migrations/judgment-*, src/lib/db/types.ts (new row types only), docs/agent.md, docs/scheduling-spec.md, docs/screenshots/planner-judgment/**, tests/**; small additions to src/components/calendar/** (layer toggle, question cards, class in event detail), src/components/todo/** and src/app/(app)/todo/** (session grouping, Anytime today, email links), src/components/shell/{nav-items.ts,sidebar-nav.tsx,mobile-nav.tsx} and src/app/(app)/layout.tsx (Questions/Priorities nav + badge).
- Must NOT: change `isolationArgs`, `childEnv`, the tmp cwd or timeout of the hermetic claude spawn; touch auth (src/lib/auth/**, login), integrations sync code (src/lib/integrations/**) or the Google calendar writer beyond calling it; request Gmail write scopes or modify mail; add dependencies; edit globals.css; commit secrets or real data; force-push; push to main; skip gates.
- Keep the existing design tokens and components (src/components/ui/**). Desktop first, then phone width.

## Steps
### 1. Spec copy, data model and stores — status: done
branch: pj-s1  batch: 1  commit: d94b3f0 (RED 48e4f33 locked; reviewer + simplicity ran; 982 tests pass; also touched tests/core/auth-migration.test.ts seeds)
API (db, userId first): triage/store `contentHash`, `normalizeTitle`, `upsertTriage`, `getTriage`, `markAnswered`, `addRule`, `listRules`; questions `createQuestion`, `listQuestions(status?)`, `answerQuestion(id, answer, text?)`, `countOpenQuestions`; profile `DEFAULT_PROFILE`, `getProfile`, `setProfile(patch)`; priorities `addPriority`, `listPriorities`, `updatePriority`, `deletePriority`; todos/store `upsertSourceTodo({source, sourceRef, title, dueAt?, estimateMin?, area?})`, `logTask(todoId, kind, estimateMin, actualMin)`. planned_sessions.todo_id is TEXT (todos.id is TEXT). A changed content hash resets answered=0.
Goal: copy the spec into the repo; migration judgment-0001 per D3; typed store modules.
Files: docs/scheduling-spec.md (cp of /home/agent/code/personal-planner/docs/handoff/scheduling-spec.md); src/lib/db/migrations/judgment-0001-judgment.sql; src/lib/db/types.ts; src/lib/triage/store.ts (event_triage, triage_rules, title normalisation, content hash); src/lib/triage/questions.ts (create/dedupe/list/answer/count open); src/lib/memory/profile.ts (get/set with defaults D7–D9, validation); src/lib/memory/priorities.ts (CRUD, rank order); src/lib/todos/store.ts (source-aware upsert with dedupe index, task_log); tests/judgment/store.test.ts.
Accept:
- AC-1.1 Given a fresh DB, when migrations run, then all D3 tables/columns/indexes exist, existing tests still pass, and the migration sorts after core/auth/goals and uses only core tables.
- AC-1.2 Given an event triaged then answered, when the same event is upserted with an unchanged content hash, then answered stays 1 and class is unchanged; when start time changes, the hash differs.
- AC-1.3 Given two open questions for the same (kind, ref), then only one exists; answering sets status, answer, answered_at; count of open questions is per user.
- AC-1.4 Given todos upserted twice with the same (source, source_ref), then one row exists; manual todos (null source_ref) are unaffected.
- AC-1.5 Given no stored profile, getProfile returns D7–D9 defaults; invalid input (bad HH:MM, floor < 0) is rejected; priorities list in rank order, scoped per user.
Tests: tests/judgment/store.test.ts
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/judgment/store.test.ts tests/core/db.test.ts
Deps: none
Owns: docs/scheduling-spec.md, src/lib/db/migrations/judgment-*, src/lib/db/types.ts, src/lib/triage/**, src/lib/memory/profile.ts, src/lib/memory/priorities.ts, src/lib/todos/store.ts, tests/judgment/store.test.ts
Status: done

### 2. Instruction files, loader, extractor and reviewer runners — status: done
branch: pj-s2  batch: 1  commit: 9969f9d (RED 9f242d3 locked; reviewer + simplicity ran; 979 tests pass)
API: `loadInstruction(name)`, `runExtractor(ctx)`, `runReviewer(ctx)` → {ok,data}|{ok:false,error}, never throw; `EXTRACTOR_SCHEMA`, `REVIEWER_SCHEMA`, `parseExtraction`; dir overridable by PLANNER_INSTRUCTIONS_DIR; runners pass `--tools ""`; D5 downgrade done in parseExtraction.
Goal: app-owned instruction files and two new hermetic Sonnet runners with JSON schemas (D14–D16).
Files: src/lib/agent/instructions/extractor.md, src/lib/agent/instructions/reviewer.md, src/lib/agent/instructions/index.ts (loader), src/lib/agent/extractor.ts, src/lib/agent/reviewer.ts (reuse spawn helpers from src/lib/agent/cli/index.ts; export them if needed without changing their behaviour), tests/fixtures/planner/extract-*.json, review-*.json, tests/planner/agent-judgment.test.ts.
Extractor output contract: `{events:[{event_id,class,reason,confidence}], tasks:[{source:"email"|"canvas", ref, title, due_at|null, estimate_min, priority 0-3, area|null, explainer|null, link|null, chunks?}], questions:[{kind, ref_type, ref_id, prompt}], profile_suggestions:[{text}]}`. Reviewer contract: `{warnings:[{text, date|null}], questions:[{kind, ref_type, ref_id, prompt}]}`. Caps on array lengths and string lengths; invalid output → error (caller falls back).
Accept:
- AC-2.1 Given instruction files on disk, when a runner is called twice with the file edited between calls, then the second spawn's prompt contains the new text (loaded each run); given a missing or empty file, the runner returns an error naming the file and spawns nothing.
- AC-2.2 Given the fake CLI, when the extractor and reviewer run, then the recorded args contain exactly the same isolation flags as runClaude (`--setting-sources ""`, `--disable-slash-commands`, `--strict-mcp-config`, empty mcp config), `--model sonnet` and a `--json-schema`; the env and cwd come from the existing childEnv/tmp-dir helpers; tests/planner/agent-cli-isolation.test.ts still passes unchanged.
- AC-2.3 Given valid, malformed, wrong-type and over-cap fixtures (both envelope modes), then valid parses to typed output and the others return an error without throwing.
- AC-2.4 extractor.md states the six category tests, the triage classes with examples, the confidence rule (D5) and the output contract; reviewer.md holds the D14 checklist and says it must not move blocks.
Tests: tests/planner/agent-judgment.test.ts, tests/fixtures/planner/extract-*.json, tests/fixtures/planner/review-*.json
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/planner/agent-judgment.test.ts tests/planner/agent-cli-isolation.test.ts tests/planner/agent-cli.test.ts
Deps: none
Owns: src/lib/agent/**, tests/planner/agent-judgment.test.ts, tests/fixtures/planner/extract-*, tests/fixtures/planner/review-*
Status: done

### 3. Placement engine and validator (pure code) — status: done
branch: pj-s3  batch: 1  commit: 8a3f79e (RED 31dee6f, 9620b60, 154fd38 each locked; reviewer + simplicity ran; verifier FAIL at ec00eb1 (frozen buffers, local deadline−1 day) → VERDICT PASS at 8a3f79e; 1014 tests)
API: `place(input: PlaceInput): PlaceResult`, `validate(result, input): Violation[]` (severity error|warning) from src/lib/planner/place/index.ts; types PlaceInput, PlaceResult, PlacedBlock, PlaceWarning, AtRisk, Cut, Violation, Routine, PlaceTask, PlaceProject, PlaceProfile, FrozenSession, TimedItem, Period. Soft collision → not placed, `soft-collision` warning, ref in softNeedsAnswer.
Goal: deterministic placement per the spec's placement order, overflow rule and D7–D12, plus the validator; no DB, no I/O.
Files: src/lib/planner/place/types.ts, place.ts, overflow.ts, validate.ts, index.ts; tests/planner/place.test.ts, tests/planner/validate.test.ts.
Interface: `place(input: PlaceInput): PlaceResult` where PlaceInput = {window {start,end}, tz, now, frozen sessions, fixed[], soft[], routines[], tasks[], projects[], periods[], profile (best_hours, free floor), priorities rank map, estimate ratios}; PlaceResult = {blocks[{category, title, start, end, ref, label?}], warnings[{code, text, date?}], atRisk[{ref, deadline}], cuts[{stage, ref, minutes}], softNeedsAnswer[ref]}. `validate(result, input): Violation[]`.
Accept:
- AC-3.1 Given a fixed class 10:00–11:00 and a flexible workout whose window covers 10:00, then the workout is never placed over the class; fixed and soft items are placed before any flexible item; a soft item colliding with a fixed one is flagged, not dropped silently.
- AC-3.2 Given fixed items at different locations back to back, then a 15-min travel buffer is kept; same location uses the boundaries buffer.
- AC-3.3 Given routines with windows and minimums, then each appears every day within its window at ≥ its minimum; sleep is respected.
- AC-3.4 Given three tasks with deadlines, then they are placed earliest deadline first, in 45–90 min chunks, ending by deadline − 1 day when possible, each chunk followed by a free block of 15 min/hour (min 10); priority ≥2 tasks land in best_hours first; estimate ratio scales durations.
- AC-3.5 Given a project with a far deadline in a busy week, then it still gets its weekly minimum; ×1.5 at ≤30 days, ×2 at ≤21 days, treated as a task at ≤14 days.
- AC-3.6 Given an overfull week, then cuts happen in order free-above-floor → project-above-minimum → routines-to-minimum, soft commitments are listed in softNeedsAnswer (not cut), and remaining unplaceable tasks appear in atRisk with a warning; no block overlaps.
- AC-3.7 Given frozen sessions (next 3 h, locked, user-moved), then they are kept as-is and nothing overlaps them; given a holiday period, school-area tasks are not placed that day unless due within 2 days; during finals project minimums are suspended.
- AC-3.8 validate() reports overlaps, a task block past its deadline, a missing routine, and a task block without a following free block; it returns [] for every place() output in these tests; a day below the free floor yields a warning.
- AC-3.9 DST: on 2026-11-01 and 2026-03-08 in America/New_York, blocks land at the right wall-clock times.
Tests: tests/planner/place.test.ts, tests/planner/validate.test.ts
TDD: required
Verifier: independent
Verify: npm run typecheck && npm run lint && npx vitest run tests/planner/place.test.ts tests/planner/validate.test.ts
Deps: none
Owns: src/lib/planner/place/**, tests/planner/place.test.ts, tests/planner/validate.test.ts
Status: done

### 4. Triage, email to-dos and maintenance to-dos — status: done
batch: 2  commit: 78055e6 (RED 281e4c4 → tightened a49318e, locked; reviewer + simplicity ran; 1134 tests)
API: `selectForExtraction(db,uid,{maxEvents?})`, `applyRules(db,uid,events)→{matched,remaining}`, `applyExtraction(db,uid,output,events)`, `fallbackClassify(db,uid,events)`, `buildExtractorContext(db,uid,now)`; `createEmailTodos(db,uid,tasks?)→ids` (no tasks → regex `extracted` fallback; Canvas source_ref = events.id), `isPromoLike`, `createMaintenanceTodos(db,uid,now)→ids`. content_hash stored "<full>:<material>".
Left for step 5: fallbackClassify `ask` rows get no confirm question; unsubscribe to-do lists no senders (title locked → put senders in explainer); maintenance week cap may miss a backup to-do across a month boundary; no callers yet.
Goal: turn extractor output (or the rule-based fallback) into event_triage rows, questions, task todos and maintenance todos.
Files: src/lib/triage/index.ts (selectForExtraction per D4, applyRules, applyExtraction with D5, fallbackClassify per D6), src/lib/todos/email.ts (email/canvas tasks: dedupe by source_ref, against existing todos by normalised title + same due date, and against Canvas assignments; skip promotions/newsletters/automated noise; Gmail link_url; explainer for priority ≥2), src/lib/todos/maintenance.ts (D18), tests/judgment/triage.test.ts, tests/judgment/email-todos.test.ts, tests/judgment/maintenance.test.ts, tests/fixtures/judgment/** (mixed-week events, email set).
Accept:
- AC-4.1 Mixed-week fixture (classes, shift, exam, accepted meeting, club event, webinar, declined invite, duplicate across calendars, OOO of a colleague, newsletter invite, ambiguous "Office hours"): with the extractor fixture each lands in the expected class with reason and confidence; with the extractor failing, fallbackClassify gives essential for class/shift/exam/accepted, noise for declined/duplicate/OOO, ask for the ambiguous ones.
- AC-4.2 An extractor `essential` with confidence 0.5, or an email-inferred fixed commitment, becomes `ask` with one open "confirm this" question.
- AC-4.3 Answered events are not re-selected for extraction unless their content hash changed materially; events matching a triage rule are classified by the rule and not sent to the LLM.
- AC-4.4 Email fixture → expected to-dos (reply needed, form, fee, professor assignment, scholarship step, appointment) with Gmail link, due date when stated, priority; promotions/newsletters produce none; a second run creates no duplicates; an email about a Canvas assignment already present is not duplicated.
- AC-4.5 Maintenance: at most 3 per ISO week and one per rule key; rerunning the same week adds none; counts in the title come from the fixture emails; nothing calls any Gmail write API.
- AC-4.6 Profile influences triage: with profile job "barista at X" and a calendar event "X shift", fallback and context both treat it as essential; profile + priorities + rules + periods are included in the extractor context.
Tests: tests/judgment/triage.test.ts, tests/judgment/email-todos.test.ts, tests/judgment/maintenance.test.ts, tests/fixtures/judgment/**
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/judgment
Deps: 1, 2
Owns: src/lib/triage/**, src/lib/todos/email.ts, src/lib/todos/maintenance.ts, tests/judgment/triage.test.ts, tests/judgment/email-todos.test.ts, tests/judgment/maintenance.test.ts, tests/fixtures/judgment/**
Status: done

### 5. Planner run rewired: extract → place → validate → review → apply — status: done
batch: 3  commit: ee20b1b (RED 9711364/5ed2da3, 92e7227, 171ed3b, 26fca7b each locked; reviewer + simplicity ran; verifier FAIL 58dd684, FAIL 7c4c51d (different defects), VERDICT PASS ee20b1b; 1116 tests)
API: `runPlanner(user, ctx, {days?: string[]})` in src/lib/planner/index.ts (replan entry; blocked run → status "error", no sessions written); src/lib/planner/inputs.ts maps DB → PlaceInput; applyPlacement re-reads live sessions and drops conflicting blocks (+ trailing free) with a warning.
Goal: one planner run per D1 using steps 1–4; weekly copy and context gaps fixed.
Files: src/lib/planner/index.ts, context.ts, apply.ts, slots.ts, weekly.ts, deterministic.ts (remove or reduce to input mapping), src/lib/planner/inputs.ts (DB → PlaceInput: fixed from essential events + fixed goals, soft from kept optional + ask tentative, routines from profile/boundaries/gym goals, tasks from open task todos + Canvas, projects from goals, priorities, periods, task_log ratios), tests/planner/run.test.ts (update), tests/planner/judgment-run.test.ts (new); existing planner tests updated only where the old LLM-placement path is superseded.
Accept:
- AC-5.1 Given the mixed-week fixture and fake extractor/reviewer, when the planner runs, then planned sessions are written only by placement code (source 'deterministic', category set), noise events are not planned around, ask events keep tentative space, validate() returns no violations, and reviewer warnings/questions are stored.
- AC-5.2 Given the extractor fails, then the run still completes with the rule-based fallback and a warning; given the reviewer fails, the run completes with a warning.
- AC-5.3 Given a question answered (Skip all like this on "Office hours"), when the next run happens, then the rule is applied, the event is hidden, and only the question's affected dates are re-placed (sessions on other days keep ids and times).
- AC-5.4 Frozen: sessions in the next 3 h and user-locked/moved sessions are never moved or deleted by a run.
- AC-5.5 Weekly copy preserves `locked` and `source` and copies fixed commitments and work blocks first, then places the rest.
- AC-5.6 Email snippet and `extracted` and academic periods reach the extractor context; periods affect placement per D12; the timezone comes from boundaries (no hard-coded America/New_York in apply.ts).
- AC-5.7 Task blocks link to their todo (todo_id and todos.session_id); placed sessions are still pushed to Google via the existing writer; the existing change-hash gate still skips a run when nothing changed.
Tests: tests/planner/judgment-run.test.ts, tests/planner/run.test.ts
TDD: required
Verifier: independent
Verify: npm run typecheck && npm run lint && npx vitest run tests/planner tests/judgment
Deps: 3, 4
Owns: src/lib/planner/** (in place/** only the frozen-soft location fix), src/lib/triage/index.ts, src/lib/todos/maintenance.ts (step 4 leftovers), tests/judgment/step5-*.test.ts, tests/planner/place.test.ts (new test only), tests/planner/run.test.ts, tests/planner/judgment-run.test.ts, tests/planner/slots.test.ts, tests/planner/followups.test.ts, tests/planner/todo-fallback.test.ts
Status: done

### 6. APIs: questions, triage overrides, profile, priorities, estimate actuals — status: done
batch: 4  commit: 4073628 (RED 068b38d; test fix 676437c before green, accepted: clash query excludes the event's own fixed/soft block; locked since; reviewer + simplicity ran; 1148 tests)
API: GET /api/questions → {questions,count}; POST /api/questions/:id {answer: required|optional|skip|skip_all, text?} → 200/202 {question,replanning}, 400/404/409. PATCH /api/planner/triage/:eventId {action: always_required|skip|skip_all_like_this} → {triage}. GET/PUT /api/planner/profile → {profile}. /api/priorities GET → {priorities}; POST {name,area,weight,notes?} → 201; PATCH {order:[ids]}; /api/priorities/:id PATCH/DELETE. PATCH /api/todos/:id {done, actual_min?}. Replan: in-process, retries 30 s ×6 when a run is active (src/lib/triage/replan.ts).
Goal: route handlers (origin-checked, auth-scoped like existing routes) for the UI.
Files: src/app/api/questions/route.ts (GET open list + count), src/app/api/questions/[id]/route.ts (POST answer per D17 → replan affected dates via the step-5 entry point, run async like /api/runs), src/app/api/planner/triage/[eventId]/route.ts (PATCH Always required / Skip this / Skip all like this), src/app/api/planner/profile/route.ts (GET/PUT), src/app/api/priorities/route.ts + [id]/route.ts (CRUD + reorder), src/app/api/todos/[id]/route.ts (accept optional actual_min, log task_log per D21), tests/judgment/api.test.ts.
Accept:
- AC-6.1 Each route rejects unauthenticated requests and cross-origin writes, and only touches the caller's rows (another user's question/event/priority id → 404).
- AC-6.2 Answering with each option has the D17 effect (class/answered, rule, memory) and triggers a replan limited to affected dates; a second answer to an answered question is rejected.
- AC-6.3 PATCH triage with "skip all like this" creates one rule and reclassifies matching events to noise.
- AC-6.4 Profile PUT validates (rejects bad times) and round-trips; priorities reorder persists rank.
- AC-6.5 Marking a task todo done logs task_log with actual from sessions or actual_min.
Tests: tests/judgment/api.test.ts
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/judgment/api.test.ts tests/planner/api.test.ts
Deps: 5
Also (push-review minors on step 5): untriaged events (no event_triage row, e.g. beyond the 150 cap) must count as tentative `ask`/soft in inputs.ts, never be planned over; email.ts due-date dedupe compares instants, not raw strings; reviewer question `kind` coerced to an allowed value in index.ts.
Owns: src/app/api/questions/**, src/app/api/planner/**, src/app/api/priorities/**, src/app/api/todos/**, tests/judgment/api.test.ts, src/lib/planner/inputs.ts, src/lib/planner/index.ts, src/lib/todos/email.ts, tests/judgment/step6-leftovers.test.ts
Status: done

### 7a. UI: questions inbox, nav badge, Day-view cards, calendar layers and event class — status: done
branch: pj-s7a  batch: 5  commit: 88ebfd0 (RED 7b90a25; fixture-only change in green accepted: 5 events moved to distinct hours because MAX_COLS=4 hid one, assertions unchanged; reviewer + simplicity + design-auditor (code) ran; 1207 tests). Known: layer param not kept on drill-down from month/year/week/mini-month; no browser check yet (step 8 screenshots).
Goal: D17/D19 in the UI.
Files: src/app/(app)/questions/page.tsx, src/components/questions/** (card, card stack, answer buttons + free text), src/components/shell/{nav-items.ts,sidebar-nav.tsx,mobile-nav.tsx}, src/app/(app)/layout.tsx (open-question count badge on Questions; Priorities nav item), src/components/calendar/** (layer toggle My plan / All events, greyed-by-class rendering, tentative dashed ask, class + reason + three buttons in event detail, question card stack on the Day view), src/components/calendar/data.ts (join event_triage), tests/judgment/questions-ui.test.tsx, tests/core/calendar*.test.ts (update only where layers change behaviour).
Accept:
- AC-7a.1 The nav shows Questions with a badge equal to the open-question count (hidden at 0) on desktop and mobile nav.
- AC-7a.2 The Questions page and the Day view card stack list open questions; each answer button calls the API and removes the card; free text submits; keyboard operable, labelled buttons.
- AC-7a.3 Calendar default layer hides noise and non-kept optional events; `?layer=all` shows them greyed with their class; ask events render tentative.
- AC-7a.4 Event detail shows class and reason, and the three buttons call PATCH triage and update the view.
Tests: tests/judgment/questions-ui.test.tsx, tests/core/calendar.test.ts, tests/core/calendar-layout.test.ts
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/judgment/questions-ui.test.tsx tests/core
Deps: 6
Owns: src/app/(app)/questions/**, src/components/questions/**, src/components/shell/nav-items.ts, src/components/shell/sidebar-nav.tsx, src/components/shell/mobile-nav.tsx, src/app/(app)/layout.tsx, src/components/calendar/**, tests/judgment/questions-ui.test.tsx, tests/core/calendar*
Status: done

### 7b. UI: profile on Memory page, Priorities page, To-do grouping — status: done
branch: pj-s7b  batch: 5  commit: 7ca4a60 (RED def9c3e → tightened 9eb60ea, locked; type-only fixes in tests/goals/todo-ui and todo-anytime-ui; reviewer + simplicity + design-auditor (code) ran; 1204 tests ×2; memory-page focus test made deterministic). Left for step 8: Gmail link not restricted to https://mail.google.com; profile "learned preferences" field is a guess with no writer → show active preference memories instead; add-priority button disabled with empty name gives no hint.
Goal: D13, D20 and the brief's to-do layout.
Files: src/app/(app)/memory/** (structured, editable profile section above memories), src/app/(app)/priorities/** (rank areas, weight 1–5, notes, reorder), src/components/todo/**, src/app/(app)/todo/**, src/lib/todos/index.ts (view data: email/maintenance todos with link, due, priority, explainer card; grouped by scheduled session; unscheduled → "Anytime today"), tests/judgment/profile-priorities-ui.test.tsx, tests/**/todo* (update).
Accept:
- AC-7b.1 Memory page shows the profile fields with current values/defaults; saving calls PUT and shows errors inline.
- AC-7b.2 Priorities page lists areas in rank order; add, edit weight/notes, move up/down persist.
- AC-7b.3 To-do page and the Day-view side panel group to-dos by the session they are scheduled into, with unscheduled ones under "Anytime today"; email to-dos show a link to the Gmail message and their due date; priority ≥2 items show the explainer card.
Tests: tests/judgment/profile-priorities-ui.test.tsx, tests/core/todo*.test.ts*
TDD: required
Verifier: standard
Verify: npm run typecheck && npm run lint && npx vitest run tests/judgment/profile-priorities-ui.test.tsx tests/core
Deps: 6
Owns: src/app/(app)/memory/**, src/app/(app)/priorities/**, src/components/todo/**, src/app/(app)/todo/**, src/lib/todos/index.ts, tests/judgment/profile-priorities-ui.test.tsx, tests/**/todo*
Status: done

### 8. End-to-end fixtures, docs/agent.md, screenshots — status: done
commit: 3634d14 (leftovers RED ba5a444; reviewer + simplicity ran; 1248 tests; e2e uses vi.mock for extractor/reviewer/Google writer with the real runPlanner). Screenshot review (supervisor): on desktop Day view the full question cards push the timeline into a strip → Finish fix. Gaps → Finish: applyExtraction questions lack affected_dates (an answer replans all days); seed due dates are fixed Feb dates, not relative to today. D15 amended: the old Haiku explainer subagent went with the old plan code; explainer text now comes from the Sonnet extractor's `explainer` field.
Also (leftovers): instruction files shipped in the runtime image (next.config.ts outputFileTracingIncludes or Dockerfile COPY) + a check; agent-judgment tests stop writing gen-*.json into tests/fixtures/planner (temp dir + absolute FAKE_CLAUDE_FIXTURE); Gmail links only rendered for https://mail.google.com/; Memory page shows learned preferences from active preference memories (drop the guessed profile field); add-priority hint when name is empty; layer param kept on calendar drill-down.
batch: 6
Goal: prove "Done means" from fixtures; document the agent pipeline.
Files: tests/judgment/e2e.test.ts (mixed week → planned view shows only essential/kept events and sessions; uncertain items become questions; answering one changes the next run; email fixtures → to-dos with links; maintenance sparse), tests/fixtures/judgment-seed.ts (throwaway DB seed, refuses without explicit DATABASE_PATH outside ./data), docs/agent.md (pipeline, categories, instruction files, models, fallback, incremental rules, how to edit instructions), docs/screenshots/planner-judgment/day-{desktop,phone}.png (Day view with question cards and to-dos at 1440x900 and 390x844) plus calendar-layers-desktop.png.
Accept:
- AC-8.1 The e2e test covers the five brief test scenarios through the real planner run with the fake CLI and passes.
- AC-8.2 Screenshots exist, taken from the seeded DB via Playwright MCP against `npm run dev` (no real credentials), showing question cards and grouped to-dos.
- AC-8.3 docs/agent.md matches the code (file paths and names exist).
- AC-8.4 Full scripts/verify.sh passes.
Tests: tests/judgment/e2e.test.ts, tests/fixtures/judgment-seed.ts
TDD: exempt (integration of already test-driven pieces, fixtures, docs and screenshots)
Verifier: independent
Verify: scripts/verify.sh
Deps: 7a, 7b
Owns: tests/judgment/e2e.test.ts, tests/fixtures/judgment-seed.ts, docs/agent.md, docs/screenshots/planner-judgment/**, Dockerfile, next.config.ts (instruction files in the runtime image only), plus for the leftovers: tests/planner/agent-judgment.test.ts, tests/fixtures/planner/fake-claude.mjs, src/components/todo/**, src/app/(app)/memory/**, src/app/(app)/priorities/**, src/components/calendar/** (layer param only), tests/judgment/step8-*.test.ts*
Status: done

## Batches
- 1: steps 1, 2, 3 (parallel, worktrees pj-s1, pj-s2, pj-s3)
- 2: step 4 · 3: step 5 · 4: step 6 · 5: steps 7a, 7b (parallel) · 6: step 8

## Decisions log
- 2026-11-12 step 5 first pass a0a09c6 (RED 9711364 → 5ed2da3 locked, GREEN eddb1dc; reviewer + simplicity ran; 1121 tests): deterministic.ts deleted, old LLM add/move/drop tests removed from run.test.ts and slots.test.ts (superseded by D1). Replan entry `runPlanner(user, ctx, {days?})`. A blocked run returns status "error" and writes no sessions; the hash is not saved. Estimate-ratio key = todo `area`. Fix pass dispatched: split-chunk double count on days replan, answered overflow questions reopening, weekly copy not atomic on blocked run, old plan code in agent/cli deleted.
- 2026-11-12 step 5 fix pass 58dd684 (RED 92e7227 locked; reviewer + simplicity ran; 1109 tests): accepted new migration judgment-0002-question-item-hash (questions.item_hash fingerprint; updated_at bumps on every sync, so it can't serve); accepted that a throw after the weekly copy keeps it (AC-5.5 test, copy dedupes on retry); a blocked run rolls the copy back. Old plan code (parsePlan, validatePlan, runClaude, PLAN_JSON_SCHEMA, INSTRUCTIONS, AGENTS, fromEnvelope) and its tests and fixtures deleted.
- 2026-11-12 step 5 verifier FAIL at 58dd684: applyPlacement does not re-read live user sessions created mid-run (old OWNED_GUARD lost), and the 2 tests guarding that were removed → fix dispatched. Also seen: tests/planner/memory-page.test.tsx:73 focus check flaky under full-suite load → step 7b makes it deterministic.
- 2026-11-12 step 5 mid-run fix 7c4c51d (RED 171ed3b locked; 1113 tests). Verifier FAIL #2 at 7c4c51d on a new defect (not the same as #1): a dropped task's trailing free block is still inserted, there is no test for a planner session moved mid-run, and the warning text is wrong → one more fix. A third FAIL means a stop.
- 2026-11-12 whole-branch verifier FAIL #1 at 1d62806. Rulings: V1 fixed/soft blocks are inputs only and are not stored as planned_sessions (events already show them; this also removes the phantom weekly copies); V2 the Day-view "Sessions and to-dos" list shows task/project sessions and "Anytime today" only, not routine/free blocks (those stay on the timeline); V3 emails are extracted oldest-unprocessed first, 100 per run, marked processed after a successful extraction or fallback (judgment-0003 migration, column on email_items allowed as an ADD COLUMN); V4 the e2e runs through runPlanner with the fake CLI (fake-claude.mjs picks a per-agent fixture, e.g. by the instruction text or schema), email and maintenance included; V5 only task and project blocks are pushed to Google Calendar, routines/free stay in-app; V6 extractor and reviewer are added to the isolation guard suite; V7 src/app/(app)/calendar/page.tsx edit accepted (brief: small calendar additions).
- 2026-11-12 verifier-defect fix ef85eff (RED 9edad27; after-red test edits accepted: TS null fix and creation date in verify-fix-v2, e2e assertions aligned with V1 (events not stored as sessions, work not placed over them); existing tests updated for V1/V5: judgment-run (3), step5-fixes (2 soft-placed assertions), run.test AC-5.7 seeds a task; new migration judgment-0003-email-judged-at; review gate no blockers on ef85eff; verify.sh green, 1288 tests). A stray untracked docs/screenshots/planner-judgment/day-desktop.png was written into the main checkout by a subagent; the owner can delete it.
- 2026-11-12 Finish pass deb8a8e (RED 16e2c20; FIN-4b tightened after red, accepted: asserts the second run is ok and changes an input so it is not skipped): questions carry affected_dates; compact Day-view question stack (1 of N, See all); seed dates relative to today; screenshots re-taken and checked by the supervisor. Review gate: reviewer + simplicity report no blockers on deb8a8e. Minors left (follow-ups): duplicate upgrade block in triage/actions.ts, double changeHash, exact sender-rule match, profile validation checks only the patch, task_log PATCH race, triage PATCH does not replan, apply.ts overwrites a manual todos.session_id, unused exports. verify.sh green, 1269 tests.
- inbox 18:16:45Z: ui-polish is restyling the calendar and layout → step 7a first merges origin/main, keeps calendar visuals as they are on main, and adds only the layer toggle, class display and question cards (smallest diff in src/components/calendar/**).
- 2026-11-12 push review (minor): agent-judgment tests write gen-*.json into tests/fixtures/planner → fix in Finish (temp dir + absolute FAKE_CLAUDE_FIXTURE, or fake-claude support for it).
- 2026-11-12 batch 1 merged at 494b56e (no conflicts, verify.sh green, 1093 tests). Cleanup of pj-s1..s3 branches and the 5 agent worktrees was blocked by the guard hook ("branch the kit did not create"); left in place for the owner/controller to remove.
- 2026-11-12 step 3 verifier note (not blocking): frozen soft items lose their location (place.ts:61 `frozenLoc` built from input.fixed only) → step 5 fixes it test-first (FrozenSession carries location; Owns of step 5 includes this one place.ts change).
- 2026-11-12 step 3 retry (RED 9620b60 locked, GREEN 4a83a61, review fix ec00eb1; 1002 tests): recovery tails after task blocks do not count toward the daily free floor (accepted); the task floor guard also applies at level 0 (accepted); the engine owes a full weekly base per project, so step 5's inputs.ts prorates `weeklyMinMin` by window length / 7 for windows under a week (no engine change).
- 2026-11-12 step 3 OPEN settled (from the spec): R1 a project's base weekly minimum is protected; when it cannot be met, cut free above floor then routines to minimum first, and only then warn `project-below-minimum`; time above the minimum stays cut stage 2. R2 stage 1 cuts free time only down to the daily floor; the trailing free block after a task is never cut. R3 strengthen the AC-3.6 order test. New red phase on pj-s3 (first attempt 7c1eb61: RED 31dee6f locked, reviewer + simplicity ran). Default tz America/New_York accepted.
- 2026-11-12 step 1 OPEN settled: todo_id TEXT accepted (matches todos.id). Answered reset on any content-hash change accepted: the hash fields (title, start, end, location, status, calendar, response) are all material. Step 4 adds the three missing store tests (bad profile patch is atomic, per-user event_triage uniqueness, updatePriority weight range) in its own red phase.
- 2026-11-12 step 2: the Docker image ships only .next/standalone, static and public, so instruction files are missing at runtime → step 8 adds them (next.config.ts outputFileTracingIncludes or a Dockerfile COPY; Owns extended) with a check.
- 2026-11-12 planning: D1–D23 above. inbox 16:49Z Priorities page → D13, step 6/7b. inbox 17:07Z main gaps → D4, AC-5.5, AC-5.6. inbox 17:32Z base/hermetic spawn → base origin/main 4d3b64d, Limits. inbox 17:32Z spec overrides → D1–D12. inbox 17:35Z instruction files → D14, step 2. inbox 18:02Z loader → step 2 (none existed on main).
