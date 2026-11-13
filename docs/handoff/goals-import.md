# Part: goals-import

## Owner's words
"Make it so it can be more than just a doc for goals and deadlines, should also be able to accept spreadsheets."
"The goals tab is good, but I want it to be autofilled by AI. Basic design principle should be AI fill in as much data as possible about the person to make a cohesive schedule."

## Done means
- Goals & deadlines import accepts spreadsheets in addition to docs: Google Sheets (via existing Picker/drive.file flow) and uploaded .csv/.xlsx. Rows go through the same extract → review → accept pipeline as docs.
- Goals tab is AI-autofilled: goals/deadlines are proposed from synced data (calendar, Canvas, email, docs/sheets, onboarding profile) and appear prefilled for one-click accept/edit, rather than empty forms.
- Prefer existing deps; for .xlsx parsing ask the controller before adding a dependency (SheetJS-like) — CSV must use no new dependency.
- Tests for spreadsheet parsing and autofill proposals; screenshots in the PR.

## Owns
- `src/lib/documents/**` (docs import pipeline), goals page/components (`src/app/(app)/goals/**`, `src/components/goals/**` — confirm), doc extractor prompts `src/lib/agent/instructions/doc-*.md`, new migration `goals-import-*.sql` if needed.

## After
None (queued only by the 4-at-once limit).

## Mode
pr

## Tier
Tier: sonnet — extends an existing pipeline; design settled here.

## Decisions so far
- Gdocs part: adapter.ts is the only writer to goals/todos; nothing written until accept. Keep that for sheets.
- Version bumps: each parallel part that touches plugins/ must bump its own patch version above main, merging main to bump again if another part merged first.
