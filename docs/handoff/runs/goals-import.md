# Run: goals-import — spreadsheets in the docs import, AI-autofilled Goals tab

Brief: issue #36 (canonical; same text as docs/handoff/goals-import.md). Branch: sup-goals-import. Mode: pr. Base: origin/main at 68de42c. Tier: sonnet.
Pre-flight: gh auth ok; ls-remote ok; Basic Memory ok.

## Findings (survey)
- Docs pipeline (merged in PR #27): src/lib/documents/{store,poll,extract,review,adapter,validate,diff,milestones,agent}.ts; Drive client src/lib/integrations/google/docs.ts (getFileMeta, exportText); add route src/app/api/documents/route.ts (accepts only mimeType application/vnd.google-apps.document); Picker wrapper src/components/documents/picker.ts (DocsView limited to docs mime); UI src/components/documents/{documents-view,review-panel,paste-link}.tsx; page src/app/(app)/documents/page.tsx.
- DB: documents.grant_id is NOT NULL and UNIQUE(user_id,file_id); there is no mime/kind column. Items: doc_items(key,kind,payload,change,status,target_*). Item kinds today: goal, scholarship, todo, commitment, profile_fact. Only adapter.ts writes goals/todos/memories.
- Extraction: DocAgent injectable; haiku extracts (doc-extractor.md), sonnet reconciles with previous items + goal titles (doc-reconciler.md); validateItems strict; 200k char cap.
- pollDocumentsSafe(db,userId,now,budget) in poll.ts is already called from runSync (src/lib/integrations/run.ts) and never throws. We own poll.ts, so the autofill hook goes there; run.ts is not touched.
- Goals page (src/app/(app)/goals/page.tsx + src/components/goals/goals-view.tsx) lists goals by tab with manual form dialog.
- scripts/verify.sh has no --only/--list: targeted check = `npm run -s typecheck && npm run -s lint && npx vitest run <files>`; full verify.sh at batch merges and Finish.

## Decided
- D1 Spreadsheet text: every spreadsheet (CSV, xlsx sheet, Google Sheet) is reduced by one pure function to the same text block the extractor reads: per sheet a title line, the header row, then rows as `Header: value; Header: value` lines (empty cells skipped), capped at 500 rows per sheet and 200k chars total. Then it goes through the existing extractDocument unchanged (same extract → review → accept pipeline). The haiku prompt gets one added paragraph on tabular input (rows are often one deadline/goal each; columns like due/deadline/status/priority).
- D2 CSV: own parser in src/lib/documents/sheet.ts (RFC 4180 quotes, CRLF, BOM, `,` `;` tab delimiter sniffed from the header line). No new dependency.
- D3 xlsx: pending Q1. Recommendation: no new dependency; a minimal reader on node:zlib (zip central directory + inflateRaw) that reads xl/workbook.xml, xl/sharedStrings.xml and xl/worksheets/sheet*.xml with limited regex/XML scanning, numbers and strings plus date serials for cells with date styles (best effort: treat numeric cells in a date-formatted style as YYYY-MM-DD). Limits: 5 MB upload, 3 sheets, zip-bomb guard (cap inflated bytes at 20 MB).
- D4 Google Sheets: Picker DocsView accepts spreadsheet mime too; add route accepts `application/vnd.google-apps.spreadsheet`; export uses Drive `export?mimeType=text/csv` (first sheet only; documented limitation) then parseCsv. Needs `documents.kind` ('doc'|'sheet'|'upload'|'autofill') to pick the export mime; stored at add time.
- D5 Uploads: POST /api/documents/upload (multipart, originOk + requireApiUser, 5 MB max, extension .csv/.xlsx only, magic-byte check for xlsx `PK`). The file is parsed in memory and never stored; a `documents` row kind='upload' (no grant, file_id = `upload:<sha256 prefix>`) holds the extraction so the existing review panel works. Uploads are skipped by the poll (one-shot); re-uploading the same content is a no-op update, changed content makes a new extraction (diff by key as usual). This needs documents.grant_id nullable: migration goals-import-0001 rebuilds `documents` (create new, copy, drop, rename; keep indexes and the FKs from doc_extractions) and adds `kind`. Coder must check how migrate() handles foreign_keys in a transaction and prove existing rows and extractions survive.
- D6 Autofill: a synthetic document row kind='autofill' (file_id `autofill`, no grant, title "Suggested from your data") owned per user. `src/lib/documents/autofill.ts` `buildAutofillContext(db,userId,now)` gathers only data that is already in the DB (profile/memory facts, existing goals titles+kinds, upcoming calendar events 30 days, Canvas/assignment todos and deadlines, recent email judgments if stored, the titles of accepted doc items, onboarding profile). Output is capped JSON. `proposeAutofill(db,userId,{agent,now})` calls the sonnet DocAgent with new instruction `src/lib/agent/instructions/goals-autofill.md` ("propose goals/deadlines/commitments/todos the data implies but are not yet tracked; fill as many fields as the data supports: kind, frequency, duration, deadline, notes with why; never invent facts; reply items with the same schema"), validates with validateItems, and writes an extraction through the same createExtraction/diff path, so unchanged proposals stay `same` and rejected keys are not re-proposed (rejected items of the previous extraction are excluded by key). The context is untrusted data in the prompt, wrapped like docBlock. Nothing is written to goals/todos until accept; adapter.ts stays the only writer.
- D7 Autofill trigger: inside pollDocumentsSafe, after document polling: run proposeAutofill only if sha256(context) differs from the last autofill extraction's content_hash and the last run is older than 6 hours; also POST /api/documents/autofill (originOk, requireApiUser, same throttle bypassed by `force`) for a "Refresh suggestions" button. Never throws.
- D8 UI: Goals page gets a "Suggested for you" section above the tabs listing pending autofill items as prefilled cards (title, kind, frequency/deadline, why) with Accept, Edit (opens the existing goal form dialog prefilled; saving accepts), and Reject; plus "Accept all". It reuses the review decide API (src/lib/documents/review.ts) and ReviewPanel pieces where they fit. Empty state when no suggestions: "Nothing to suggest yet" + Refresh. The Documents page gets an Upload spreadsheet button and the Picker offers sheets. Screenshots at 1440x900 and 390x844 in docs/screenshots/goals-import/.
- D9 Tests with fixtures under tests/documents/fixtures/ (small CSV files, a tiny generated xlsx built in the test with node:zlib, a Drive CSV export), fake DocAgent, no network.

## Limits
- Owns (brief): src/lib/documents/**, src/app/api/documents/**, src/app/(app)/goals/**, src/components/goals/**, src/components/documents/**, src/lib/integrations/google/docs.ts (export mime only), src/lib/agent/instructions/doc-*.md and goals-autofill.md plus its registration line in src/lib/agent/instructions/index.ts if needed, migration src/lib/db/migrations/goals-import-0001-*.sql, tests/documents/**, tests/core/auth-migration.test.ts (seed only, if the rebuild needs it), docs/setup-google.md (one sentence on sheets), docs/screenshots/goals-import/**, this run file.
- Must NOT: add dependencies (xlsx needs controller OK, see Q1); edit src/lib/planner/**, src/lib/memory/**, src/lib/integrations/run.ts, calendar files, OAuth files; write goals/todos outside adapter.ts; store uploaded file bytes; commit secrets or real data; force-push; push to main; skip gates.
- Version bump: if the change touches plugins/, bump the patch version above main (it should not).

## Steps
### 1. Spreadsheet text reader (CSV + xlsx) — status: done (RED 04d040a locked, GREEN 9c4ab71, hardening c9c0574; A1: no xlsx dep)
Goal: pure functions that turn CSV text or xlsx bytes into the extractor text block (D1–D3). Parts that depend on Q1 (xlsx) wait for the answer; do CSV first.
Files: src/lib/documents/sheet.ts, src/lib/agent/instructions/doc-extractor.md, tests/documents/sheet.test.ts, tests/documents/fixtures/sheet-*.csv.
Accept:
- AC-1.1 Given a CSV with quoted commas, embedded newlines, CRLF and a BOM, when parseCsv runs, then rows match exactly; a `;` or tab delimited header line is sniffed.
- AC-1.2 Given a CSV with header `Task,Due,Status` and 2 rows, when sheetToText runs, then the output has the header context and one `Task: x; Due: 2026-12-01; Status: open` line per row, empty cells skipped.
- AC-1.3 Given 5000 rows, then output holds at most 500 rows per sheet and at most 200k chars, and says it was truncated.
- AC-1.4 Given a generated minimal xlsx (shared strings, a number, a date-styled serial), when readXlsx runs, then sheet names, strings and the date as YYYY-MM-DD come out; a non-zip buffer, a zip bomb (inflated > 20 MB) and a corrupt entry each return an error result and never throw.
Tests: tests/documents/sheet.test.ts
TDD: required
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents/sheet.test.ts tests/documents/extract.test.ts
Verifier: standard
Deps: none
Owns: src/lib/documents/sheet.ts, src/lib/agent/instructions/doc-extractor.md, tests/documents/sheet.test.ts, tests/documents/fixtures/sheet-*

### 2. Migration and Google Sheets support — status: done (RED a8f8156 locked, GREEN 6672ac1, VERDICT PASS; sheet link parse 395405e)
Goal: D4 and the schema change of D5/D6: documents.kind, nullable grant_id, export mime per kind, Picker and add route accept sheets, poll handles sheets (and skips upload/autofill).
Files: src/lib/db/migrations/goals-import-0001-document-kinds.sql, src/lib/documents/{store,types,poll}.ts, src/lib/integrations/google/docs.ts, src/app/api/documents/route.ts, src/components/documents/{picker.ts,documents-view.tsx}, tests/documents/sheets.test.ts, tests/core/auth-migration.test.ts (only if seeds need it).
Accept:
- AC-2.1 Given a DB at the current schema with documents, extractions and items, when the new migration runs, then all rows survive, kind='doc', cascade deletes still work, and migrate is idempotent.
- AC-2.2 Given a grant, when POST /api/documents adds a Google Sheet (files.get mimeType spreadsheet) and a PDF, then the sheet is stored with kind='sheet' and the PDF is rejected.
- AC-2.3 Given a kind='sheet' document whose modifiedTime changed, when pollDocuments runs, then export is requested with mimeType=text/csv, the CSV goes through sheetToText, and extractDocument gets that text; kind 'doc' still uses text/plain.
- AC-2.4 Given kind 'upload' or 'autofill' rows, then pollDocuments skips them without any Drive call or error count.
- AC-2.5 The Picker offers documents and spreadsheets (mime list includes both) and the UI copy says "docs and sheets".
Tests: tests/documents/sheets.test.ts
TDD: required
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents tests/core
Verifier: independent (migration)
Deps: 1
Owns: src/lib/db/migrations/goals-import-0001-*, src/lib/documents/store.ts, src/lib/documents/types.ts, src/lib/documents/poll.ts, src/lib/integrations/google/docs.ts, src/app/api/documents/route.ts, src/components/documents/picker.ts, src/components/documents/documents-view.tsx, tests/documents/sheets.test.ts, tests/core/auth-migration.test.ts

### 3. Spreadsheet upload — status: done (RED a56dfa7 locked, GREEN 88e5418; oversize returns 413)
Goal: D5 upload route and UI button.
Files: src/app/api/documents/upload/route.ts, src/lib/documents/upload.ts, src/components/documents/upload-button.tsx, src/components/documents/documents-view.tsx, tests/documents/upload.test.ts.
Accept:
- AC-3.1 Given a signed-in user, when POST /api/documents/upload with a small .csv and a good Origin, then a kind='upload' document exists and a ready extraction with items (fake agent) can be reviewed on /documents; bad Origin → 403; signed out → 401.
- AC-3.2 Given a .xlsx upload, then it is parsed with readXlsx and extracted; a .pdf, a file over 5 MB, an xlsx without `PK` magic, or an empty file → 400 with a clear message; no file bytes are stored anywhere.
- AC-3.3 Given the same file uploaded twice, then no second document and no new extraction; given changed content under the same filename, then a new extraction with diffed changes.
- AC-3.4 Another user's uploads and reviews never appear for this user.
- AC-3.5 Accepting an item from an upload creates the goal/todo only through adapter.ts.
Tests: tests/documents/upload.test.ts
TDD: required
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents
Verifier: standard
Deps: 2
Owns: src/app/api/documents/upload/**, src/lib/documents/upload.ts, src/components/documents/upload-button.tsx, tests/documents/upload.test.ts (documents-view.tsx edit coordinated: step 2 finished first)

### 4. Autofill proposals — status: done (RED 2d1bcb1 locked, GREEN e2138c3, VERDICT PASS; follow-ups folded into step 5)
Goal: D6–D7: context builder, proposer, instruction file, throttled hook in pollDocumentsSafe, refresh route.
Files: src/lib/documents/autofill.ts, src/lib/agent/instructions/goals-autofill.md, src/lib/agent/instructions/index.ts (only if registration is needed), src/lib/documents/poll.ts, src/app/api/documents/autofill/route.ts, tests/documents/autofill.test.ts.
Accept:
- AC-4.1 Given a user with a Canvas assignment todo, a calendar event and a profile fact, when buildAutofillContext runs, then the JSON contains them, is capped in size, and contains no tokens or other users' data.
- AC-4.2 Given a fake agent returning 2 goals and 1 deadline todo, when proposeAutofill runs, then an autofill document exists with a ready extraction of 3 `new` items; no row in goals/todos changed.
- AC-4.3 Given the user rejected key `x`, when proposeAutofill runs again with the agent returning `x`, then `x` is not shown again; an unchanged accepted/pending item is `same`.
- AC-4.4 Given invalid agent output, then the extraction is `failed`, nothing shown, and the function does not throw.
- AC-4.5 Given the context hash unchanged or the last run under 6 h ago, then pollDocumentsSafe makes no agent call; with changed context and a stale last run it makes exactly one.
- AC-4.6 POST /api/documents/autofill: bad Origin → 403, signed out → 401, `force` bypasses the throttle but not auth; the context is wrapped as untrusted data in the prompt (test asserts the wrapper).
Tests: tests/documents/autofill.test.ts
TDD: required
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents
Verifier: independent (prompt input from synced data)
Deps: 2
Owns: src/lib/documents/autofill.ts, src/lib/agent/instructions/goals-autofill.md, src/lib/agent/instructions/index.ts, src/lib/documents/poll.ts, src/app/api/documents/autofill/**, tests/documents/autofill.test.ts

### 5. Goals tab: Suggested for you — status: doing
Extra scope (step 4 verifier findings, Owns extended to src/lib/documents/autofill.ts, src/app/api/documents/autofill/route.ts, tests/documents/autofill-followup.test.ts; tests/documents/autofill.test.ts stays locked): (a) apply carryPending in autofill so a never-reviewed pending suggestion stays visible instead of turning `same`; (b) throttle compares against the last `ready` extraction, so a failed run retries; (c) all-day events (YYYY-MM-DD) included in the context window; (d) route returns an error status (502 generic) when the agent run failed, so the UI shows its error state, and `force` is rate-capped (e.g. min 30 s between forced runs per user); (e) unused `force` param removed or used.
Goal: D8 UI on the Goals page; prefilled accept/edit/reject; screenshots.
Files: src/app/(app)/goals/page.tsx, src/components/goals/suggestions.tsx, src/components/goals/goals-view.tsx, src/components/documents/review-panel.tsx (reuse only), tests/goals/suggestions.test.tsx, docs/screenshots/goals-import/**, docs/setup-google.md.
Accept:
- AC-5.1 Given pending autofill items, when the Goals page renders, then each shows as a prefilled card (title, kind, frequency/deadline, reason) above the tabs; Accept calls the review decide API and the goal appears in its tab after refresh.
- AC-5.2 Edit opens the existing goal form dialog prefilled with the item's values; saving accepts the item with the edited payload.
- AC-5.3 Reject hides the item and it is not proposed again (see AC-4.3). Accept all handles every pending suggestion.
- AC-5.4 With no suggestions the section shows an empty state with a Refresh button that calls POST /api/documents/autofill and shows a loading and an error state.
- AC-5.5 Screenshots at 1440x900 and 390x844 of Goals with suggestions and of Documents with the upload button are in docs/screenshots/goals-import/ and the layout has no horizontal scroll at 390px.
- AC-5.6 docs/setup-google.md says sheets work with the same drive.file grant (one sentence).
Tests: tests/goals/suggestions.test.tsx
TDD: required
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/goals tests/documents
Verifier: standard
Deps: 3, 4
Owns: src/app/(app)/goals/**, src/components/goals/**, tests/goals/suggestions.test.tsx, docs/screenshots/goals-import/**, docs/setup-google.md

## Batches
- Batch 1: step 1. Batch 2: step 2. Batch 3: steps 3, 4 (disjoint except none shared; documents-view.tsx only in 3). Batch 4: step 5. Then Finish.

## Decisions
- Nested/parallel: steps run one at a time unless stated; batch 3 is the only parallel batch.
- A1 (controller): no xlsx dependency; zlib reader, 5 MB input cap, decompressed-size cap, real xlsx fixture. Done in step 1.
- Batch 3 changed to sequential: step 3 then step 4 (no worktree isolation, less merge overhead).
- Minors from step 2 verifier: store.addDocument ON CONFLICT does not update kind; export mimeType not URL-encoded (literal values only). Drive CSV export is first sheet only (documented).
- Step 3 must cap the request body before buffering (xlsx 5 MB cap exists only in readXlsx).
