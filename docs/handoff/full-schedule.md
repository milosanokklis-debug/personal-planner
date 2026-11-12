# full-schedule

## Idea (owner's words)
"The application is not actually planning out a schedule for me. Make sure the sonnet agent is reading the schedule and events, planning out work times, sleep times, free time, homework times, and such (the whole schedule should be full of something). As well, make sure the questions tab does not ask questions about things that have already happened to make determinations. I think the questions tab should work more as an interactive window with the assistant who adjusts the schedule in real time. Finally, the questions windows and everything but the calendar window have too much blank space to the sides. Fix all of these things please."

## What done means
1. **A full schedule.** After a sync/plan run on real data, every hour of every planned day (today forward, through the planning window) is covered by something: fixed/soft events, sleep, meals and other routines, work shifts, homework/task blocks, project blocks, travel buffers, and labelled free time (wellbeing/social). No unlabelled gaps on the calendar. Find out *why* the current pipeline (PR #25: Sonnet extractor → `src/lib/planner/place` → validator → Sonnet reviewer) yields an empty or near-empty schedule (extractor not given the events/calendar, routines missing from the profile defaults, placement window, routine/free blocks not rendered, run never triggered, etc.) and fix the real cause. The extractor must actually read the calendar events, email/homework items and Google Docs goals it is supposed to read. Routines (sleep, meals, shower, workout) need sensible defaults when the profile has none, so a new user still gets a full day. Remaining time becomes labelled free blocks. Keep the spec's rule: the LLM classifies and estimates; code places.
2. **No questions about the past.** The questions inbox never asks about events, emails or deadlines that have already ended/passed. Filter at generation (extractor/triage) and at display; expire existing stale questions.
3. **Questions tab becomes a chat with the assistant.** An interactive window where the owner talks to the planner assistant (Sonnet) in natural language ("move my workout to the evening", "I have a shift Friday 4–9", "I'm sick today, clear the afternoon") and the schedule updates in real time: the assistant turns the message into structured changes (profile/routine edits, new fixed commitments, locks, task changes), the deterministic placer replans the affected dates, and the calendar reflects it without a page reload. Pending "confirm this" questions show up inside the conversation as assistant messages the owner can answer by button or by typing. Keep history of the conversation.
4. **Less side blank space.** The questions/assistant page and every page except the calendar use the available width sensibly on desktop (no narrow centred column with large empty gutters); keep phone layout working (16px gutter, no horizontal scroll).
5. `scripts/verify.sh` passes; screenshots of a full day/week, the assistant chat after an adjustment, and two other pages at desktop width in `docs/screenshots/full-schedule/`.

## Owns
Everything needed: `src/lib/planner/**`, `src/lib/agent/**`, questions/assistant page and API routes, shared layout/page-shell components, tests. No other part runs.

## After
none

## Mode
local

## Tier
Tier: opus — cross-module diagnosis (pipeline, placement, agent instructions) plus a new interactive assistant feature.

## Decisions so far
- Follows docs/scheduling-spec.md (owner-approved; now untracked at docs/handoff/scheduling-spec.md — commit it with this part) and the planner-judgment decisions in Basic Memory: six categories, placement order, overflow rule, frozen next 3h + user-locked blocks, LLM never places blocks.
- Routine and free blocks may stay app-only (not pushed to Google Calendar) as decided in PR #25, but they must be visible on the app's calendar so the day looks full.
- The chat assistant uses Sonnet through the existing agent spawn path (API when ANTHROPIC_API_KEY set, CLI fallback). It may only change the schedule through structured tool/JSON actions that code validates and applies; it never writes block times directly except as a locked fixed commitment the owner stated.
- Gmail stays read-only.
