# Run: gdocs — import Google Docs (goals, scholarships, plans) and schedule them

Brief: issue #26 (canonical; same text as docs/handoff/gdocs.md). Branch: sup-gdocs. Mode: pr. Base: origin/main at dd70b2a. Tier: opus.
Pre-flight: gh auth ok; ls-remote ok; Basic Memory ok; orchestrator probe: coder + reviewer spawned OK.
Parallel part: planner-judgment (PR #25, branch sup-planner-judgment, still open). It adds exports to src/lib/agent/cli/index.ts (spawnClaude, isolationArgs, claudeBin, envelopeValue, obj, arr), src/lib/agent/instructions/index.ts (loadInstruction), src/lib/memory/profile.ts (getProfile/setProfile) and the new category model. Steps 1-6 do not depend on it; step 7 runs after it merges.

## Findings (survey)
- Linking OAuth: src/lib/integrations/google/oauth.ts (linkAuthUrl sets include_granted_scopes=true, prompt=consent), callback src/app/api/integrations/google/callback/route.ts upserts linked_accounts (scopes column, encrypted tokens via src/lib/crypto). No route gives an access token to the browser today (accounts-loader.ts:32).
- Tokens: src/lib/integrations/google/tokens.ts getAccessToken(db,userId,accountId); client.ts googleFetch (401 → forced refresh + retry, TokenFailureError).
- Migrations: src/lib/db/index.ts applies src/lib/db/migrations/*.sql once, sorted by name; docs-0001-*.sql sorts after core. Tests: openDb(":memory:") + migrate(db).
- goals (createGoal, validateGoalInput in src/lib/goals/{index,schema}.ts) have no link column; todos (createTodo, validateTodoInput in src/lib/todos/index.ts) have link_url, explainer, priority, due. Memory: createMemory / proposeMemories in src/lib/memory/index.ts.
- Sync: src/lib/integrations/run.ts runSync loops linked accounts; narrowest hook is one guarded call after the loop. scheduler/run.ts calls sync then plan.
- CLI runner (main): spawnClaude/isolationArgs are private; PR #25 exports them. Tests use PLANNER_CLAUDE_BIN=tests/fixtures/planner/fake-claude.mjs.
- UI: server pages call requireUser() and read the DB; API routes use requireApiUser() + originOk(req). src/proxy.ts PROTECTED list + matcher; nav in src/components/shell/nav-items.ts. shadcn ui: avatar, button, card, dropdown-menu, input, label, sheet, tabs.
- No CSP in next.config.ts, so the Picker script (https://apis.google.com/js/api.js) loads.
- scripts/verify.sh has no --only/--list: it runs npm lint, typecheck, test. Targeted check = `npm run -s typecheck && npm run -s lint && npx vitest run <files>`.

## Decided
- D1 Separate docs grant (pending Q1): the Picker needs an OAuth token in the browser. The linked-account token carries gmail.readonly/calendar scopes, so it never goes to the browser. Instead each linked Google account gets its own docs grant with scopes `openid email https://www.googleapis.com/auth/drive.file` only, `include_granted_scopes=false`, `access_type=offline`, `prompt=consent`, `login_hint=<account email>`, PKCE + state cookie (same pattern as the link route). Callback /api/documents/google/callback checks the ID token `sub` equals the linked account's external_id, refuses if drive.file was not granted, stores encrypted tokens in `doc_grants`. Requested only when the user first adds a document for that account.
- D2 Picker token route: POST /api/documents/picker-token {accountId} (originOk + requireApiUser) returns {accessToken, expiresAt, developerKey, appId} for the user's own grant only; token is the drive.file-only token, refreshed server-side. Env names: GOOGLE_PICKER_API_KEY, GOOGLE_CLOUD_PROJECT_NUMBER (names only in .env.example).
- D3 Adding a doc: client Picker (DocsView, mimeTypes application/vnd.google-apps.document, multiselect) → POST /api/documents {accountId, fileIds[]}. Server re-checks each file with Drive files.get (fields id,name,mimeType,modifiedTime,webViewLink) using the grant; stores only Google Docs. Pasted link: parse the file id from docs.google.com/document/d/<id>, open the Picker with DocsView.setFileIds([id]) so the user confirms it (drive.file only grants access to picked files).
- D4 Reading: Drive v3 files/{id}/export?mimeType=text/plain (cap 200 KB of text). Poll: for each document, files.get modifiedTime; unchanged → skip (no export, no agent). Changed → export, sha256 of text; same hash → only store modifiedTime. Different → new extraction. A 404/403 marks the document `lost` (not an error for the account).
- D5 Extraction: two calls through one injectable runner `DocAgent = (req:{model:"haiku"|"sonnet", instruction:string, input:string, schema:object}) => Promise<{ok:true,value:unknown}|{ok:false,error:string}>`. Haiku extracts raw items from the text; Sonnet reconciles them with the previous accepted items and the user's existing goals (titles only) into the final list, each item with a stable `key` (slug of its subject, reused for the same item across re-reads). Output is validated strictly (caps: 60 items, strings ≤ 500, titles ≤ 120, dates YYYY-MM-DD); invalid output → extraction `failed`, nothing shown. Doc text is wrapped as untrusted data in the prompt.
- D6 Item kinds: `goal` (title, notes, kind from goal kinds, deadline?), `scholarship` (title, deadline, requirements[] → milestones), `todo` (title, due?, notes), `commitment` (recurring: title, frequency, duration_min → becomes a goal with frequency), `profile_fact` (text). Scholarships expand to milestones by code when the model gives none or bad dates: one todo per requirement (essay draft, ask for letters, transcript, submit), spread evenly between today+1 and deadline−1 day, letters first (longest lead), submit on deadline−1. Past-deadline items are flagged `deadline passed` and default to reject.
- D7 Review and diff: each extraction gives items with change = new | changed | removed | same (by key, compared with the previous extraction's items). First extraction: all `new`, nothing applied until the user accepts. Later: only new/changed/removed need a decision; `same` are hidden by default. Actions per item: accept, edit (then accept), reject; plus "accept all new". Accepting `changed` updates the earlier target; accepting `removed` deletes/deactivates the earlier target (goal active=0; todo deleted if not done).
- D8 Adapter: src/lib/documents/adapter.ts is the only code that writes goals/todos/memories from doc items: `applyItem(db, userId, item, doc) → {targetKind, targetId}` and `retractItem`. Goals get notes prefix "From doc: <title>"; todos get link_url = doc webViewLink and explainer "From <doc title>". Profile facts → createMemory(kind "preference") until planner-judgment's profile exists (pending Q5). Provenance lives in doc_items.target_kind/target_id (own table, no ALTER of goals/todos). Step 7 maps it to planner-judgment's Projects/Tasks in this one file.
- D9 UI: new page /documents ("Documents" nav item, pending Q2) with: per linked Google account a "Connect Google Docs" / "Add document" button, a paste-a-link field, the documents list (title, last read, status, open link, remove), and a review panel per document (items grouped by what they become, change badges, inline edit, accept/reject, accept all). Uses existing shadcn ui and goals dialog patterns; no new deps. Desktop 1440x900 and phone 390x844 screenshots in docs/screenshots/gdocs/.
- D10 Tests use recorded fixtures under tests/documents/fixtures/ (Drive files.get, export, token endpoint) via vi.stubGlobal("fetch"); agent runs use an injected fake DocAgent; no network, no real data.

## Limits
- Owns (brief): src/lib/integrations/google/docs*, src/lib/documents/**, src/app/api/documents/**, src/app/(app)/documents/**, src/components/documents/**, src/lib/db/migrations/docs-*, docs/setup-google.md (Docs section only), .env.example (names only), tests/documents/**, docs/screenshots/gdocs/**, this run file.
- Additive one-line edits only after controller OK: src/proxy.ts (protect /documents), src/components/shell/nav-items.ts (nav item), src/lib/integrations/run.ts (one guarded pollDocuments call, step 7), src/lib/agent/instructions/** (doc-extractor file + registration, step 7).
- Must NOT: edit src/lib/planner/**, src/lib/memory/**, src/lib/agent/** (except instructions, step 7), calendar files, linked-account OAuth files; give the linked-account token to the browser; add dependencies; commit secrets, .env or real docs; force-push; push to main; skip gates.

## Steps
### 1. Docs data model and store — status: done (commit 5c8d669, RED eed7bd2 locked, VERDICT PASS)
Goal: docs-0001 migration and store functions for grants, documents, extractions, items.
Files: src/lib/db/migrations/docs-0001-documents.sql, src/lib/documents/store.ts, src/lib/documents/types.ts, tests/documents/store.test.ts.
Tables: doc_grants(id, user_id, linked_account_id UNIQUE per user, scopes, access_token_enc, refresh_token_enc, expires_at, status active|reauth, created_at); documents(id, user_id, grant_id, file_id, title, web_url, modified_time, content_hash, status active|lost|error, last_error, last_checked_at, UNIQUE(user_id,file_id)); doc_extractions(id, document_id, modified_time, content_hash, status pending|ready|failed, error, created_at); doc_items(id, extraction_id, document_id, key, kind, payload JSON, change, status pending|accepted|rejected|superseded, target_kind, target_id, decided_at). FKs cascade on user/document delete.
Accept:
- AC-1.1 Given a fresh DB, when migrate runs, then the four tables exist and migrate is idempotent.
- AC-1.2 Given a user, when addDocument is called twice for the same file id, then one row exists; another user's listDocuments does not see it.
- AC-1.3 Given an extraction with items, when listReview(docId) is called, then it returns the latest ready extraction's items with change and status; items of other users' documents are never returned.
- AC-1.4 Given a document deleted, then its extractions and items are gone (cascade).
Tests: tests/documents/store.test.ts
TDD: required
Verifier: independent (migration)
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents/store.test.ts tests/core
Deps: none
Owns: src/lib/db/migrations/docs-0001-documents.sql, src/lib/documents/store.ts, src/lib/documents/types.ts, tests/documents/store.test.ts

### 2. Docs grant OAuth and Picker token — status: done (branch: gdocs-step2, batch: 2, commit 04cce85, RED 0053189 locked, VERDICT PASS)
Goal: D1–D2. Start route, callback, encrypted token storage with refresh, picker-token route.
Files: src/lib/integrations/google/docs-oauth.ts, src/lib/integrations/google/docs-tokens.ts, src/app/api/documents/google/route.ts, src/app/api/documents/google/callback/route.ts, src/app/api/documents/picker-token/route.ts, tests/documents/oauth.test.ts, tests/documents/fixtures/token-*.json.
Accept:
- AC-2.1 Given a signed-in user with a linked Google account, when GET /api/documents/google?accountId=<id>, then it redirects to Google with scope exactly "openid email https://www.googleapis.com/auth/drive.file", include_granted_scopes=false, access_type=offline, login_hint=<account email>, PKCE challenge, and sets state/verifier cookies; another user's account id → 404.
- AC-2.2 Given the callback with a matching state, when the ID token sub equals the linked account's external_id and drive.file is granted, then a doc_grants row with encrypted tokens is stored and it redirects to /documents?connected=1; sub mismatch → no row, ?error=account_mismatch; missing scope → ?error=insufficient_scope; bad state → ?error=state.
- AC-2.3 Given a stored grant, when POST /api/documents/picker-token {accountId} with a good Origin, then it returns the drive.file token (refreshed if within 60 s of expiry), developerKey and appId; bad Origin → 403; no grant → 404 {needsConnect:true}; the linked account's own token is never returned (test checks the value).
- AC-2.4 Given the refresh endpoint returns invalid_grant, then the grant is marked reauth and the route returns 409 {needsConnect:true}.
Tests: tests/documents/oauth.test.ts
TDD: required
Verifier: independent (auth, token exposure)
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents/oauth.test.ts tests/sync/google-oauth-scopes.test.ts
Deps: 1
Owns: src/lib/integrations/google/docs-oauth.ts, src/lib/integrations/google/docs-tokens.ts, src/app/api/documents/google/**, src/app/api/documents/picker-token/**, tests/documents/oauth.test.ts, tests/documents/fixtures/token-*

### 3. Drive client, add-document route, change detection poll — status: done (branch: gdocs-step3, batch: 3, commit 6b3d276, RED 57fd0d2 locked)
Goal: D3–D4. docsFetch with the grant token (401 → refresh once), files.get + export, POST/GET/DELETE /api/documents, pollDocuments(db, userId, now, {agent}) which calls the extraction (step 4) through an injected function.
Files: src/lib/integrations/google/docs.ts, src/lib/documents/poll.ts, src/app/api/documents/route.ts, src/app/api/documents/[id]/route.ts, tests/documents/poll.test.ts, tests/documents/fixtures/drive-*.json, tests/documents/fixtures/doc-*.txt.
Accept:
- AC-3.1 Given a grant, when POST /api/documents {accountId, fileIds:[a,b]} and Drive files.get returns a Google Doc for a and a PDF for b, then only a is stored (title, web_url, modified_time) and the reply lists b as rejected; invalid ids (not [A-Za-z0-9_-]{10,200}) → 400; bad Origin → 403.
- AC-3.2 Given a stored doc whose files.get modifiedTime equals the stored one, when pollDocuments runs, then no export call and no extraction happen (skipped count 1).
- AC-3.3 Given a changed modifiedTime and new text, then export is called once and the extract function is called with the text; same text hash → only modified_time is updated, no extraction.
- AC-3.4 Given files.get returns 404, then the document status becomes lost and pollDocuments still returns normally; a grant in reauth is skipped; pollDocuments never throws.
- AC-3.5 Given DELETE /api/documents/<id> of another user's doc → 404; own doc → removed (targets already created stay).
Tests: tests/documents/poll.test.ts
TDD: required
Verifier: standard
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents/poll.test.ts
Deps: 1, 2
Owns: src/lib/integrations/google/docs.ts, src/lib/documents/poll.ts, src/app/api/documents/route.ts, src/app/api/documents/[id]/route.ts, tests/documents/poll.test.ts, tests/documents/fixtures/drive-*, tests/documents/fixtures/doc-*

### 4. Extraction, validation, milestones and diff — status: done (branch: gdocs-step4, batch: 2, commit 92b923a, RED 1dd6cd4/71740da, edge-case tests f47c724, locked)
Goal: D5–D7 (logic). extractDocument(db, userId, docId, text, {agent, now}) runs Haiku extract then Sonnet reconcile through the injected DocAgent, validates, expands scholarships to milestones, diffs by key against the previous extraction, stores a ready extraction. Instruction text lives in src/lib/documents/instructions.ts for now (moved in step 7).
Files: src/lib/documents/extract.ts, src/lib/documents/validate.ts, src/lib/documents/milestones.ts, src/lib/documents/diff.ts, src/lib/documents/instructions.ts, tests/documents/extract.test.ts, tests/documents/fixtures/agent-*.json.
Accept:
- AC-4.1 Given a fixture doc with two goals and one scholarship (deadline + essay, two letters, transcript) and fake agent outputs, when extractDocument runs, then a ready extraction holds the goals and a scholarship with 4+ milestone todos, all due strictly before the deadline and after today, letters before essay-submit, in deadline order.
- AC-4.2 Given agent output that is malformed, over the caps, or has bad dates, then the extraction is failed with an error and no items are stored.
- AC-4.3 Given a previous extraction (keys g1,g2,s1) and a new one (g1 same, g2 changed title, s1 gone, g3 new), then changes are same/changed/removed/new respectively.
- AC-4.4 Given the reconcile step, then the Sonnet call input contains the previous items and the user's goal titles, the doc text is inside an untrusted-data block, and the haiku call uses model "haiku", reconcile "sonnet".
- AC-4.5 Given a scholarship with a past deadline, then its items carry flag "deadline_passed".
Tests: tests/documents/extract.test.ts
TDD: required
Verifier: standard
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents/extract.test.ts
Deps: 1
Owns: src/lib/documents/extract.ts, src/lib/documents/validate.ts, src/lib/documents/milestones.ts, src/lib/documents/diff.ts, src/lib/documents/instructions.ts, tests/documents/extract.test.ts, tests/documents/fixtures/agent-*

### 5. Adapter and review API — status: done (batch: 4, commit 0f0c47d, RED 81a8e75 locked)
Goal: D7–D8. adapter.ts applyItem/retractItem; GET /api/documents/[id]/review; POST /api/documents/[id]/review {decisions:[{itemId, action: accept|reject|edit, payload?}]} and {acceptAllNew:true}.
Files: src/lib/documents/adapter.ts, src/lib/documents/review.ts, src/app/api/documents/[id]/review/route.ts, tests/documents/review.test.ts.
Accept:
- AC-5.1 Given a ready extraction, when nothing is accepted, then no goals/todos/memories exist for the user.
- AC-5.2 Given accept on a goal item and a scholarship item, then one goal (notes start "From doc: <title>") and the milestone todos exist, each todo with link_url = the doc web_url, due dates kept, and doc_items rows record target_kind/target_id.
- AC-5.3 Given edit with a new title/due, then the created target uses the edited values (validated with validateGoalInput / validateTodoInput; invalid edit → 400, nothing created).
- AC-5.4 Given a later extraction where the goal is changed and a todo removed, when both are accepted, then the existing goal is updated (no duplicate) and the todo deleted if not done (kept if done).
- AC-5.5 Given reject, then nothing is created and the item is not shown again as new in the next extraction if unchanged.
- AC-5.6 Another user's document id → 404; bad Origin → 403; profile_fact accept → one memory (kind preference).
Tests: tests/documents/review.test.ts
TDD: required
Verifier: standard
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents
Deps: 3, 4
Owns: src/lib/documents/adapter.ts, src/lib/documents/review.ts, src/app/api/documents/[id]/review/**, tests/documents/review.test.ts

### 6. Documents page, Picker and review UI — status: done (batch: 5, commit 90f06ab, RED 72ff81b locked; follow-up 6b below)
Goal: D9 and D3 (client). /documents page, Picker loader component, paste-a-link, documents list, review panel. Nav item + proxy protection (pending Q2). Screenshots with fixture data (seed script under tests/documents/, throwaway DB, fake Picker not needed: seed documents/extractions directly).
Files: src/app/(app)/documents/**, src/components/documents/**, src/components/shell/nav-items.ts (one line), src/proxy.ts (one entry), tests/documents/ui.test.tsx, tests/documents/seed.ts, docs/screenshots/gdocs/**.
Accept:
- AC-6.1 Given a user with no grant for an account, then the account row shows "Connect Google Docs" linking to /api/documents/google?accountId=…; with a grant it shows "Add document".
- AC-6.2 Given a pasted link https://docs.google.com/document/d/<id>/edit, then the id is parsed (unit test of the parser) and a bad link shows an inline error.
- AC-6.3 Given a seeded extraction, then the review panel lists items grouped by what they become with new/changed/removed badges, and accept/reject/edit call the review API (component test with mocked fetch).
- AC-6.4 Given /documents signed out, then the proxy redirects to /login.
- AC-6.5 Screenshots of the documents list and review panel at 1440x900 and 390x844 exist in docs/screenshots/gdocs/, no horizontal scroll on phone.
Tests: tests/documents/ui.test.tsx
TDD: required (AC-6.2, 6.3, 6.4); visual layout exempt
Verifier: standard
Verify: npm run -s typecheck && npm run -s lint && npx vitest run tests/documents
Deps: 2, 5
Owns: src/app/(app)/documents/**, src/components/documents/**, src/components/shell/nav-items.ts, src/proxy.ts, tests/documents/ui.test.tsx, tests/documents/seed.ts, docs/screenshots/gdocs/**

### 7. Merge planner-judgment, bind runner, sync hook, map adapter — status: done (batch: 6; PR #25 merged as e1371a2; commit 7eae584)
Goal: after PR #25 merges: merge origin/main; production DocAgent in src/lib/documents/agent.ts using cli's spawnClaude/isolationArgs/claudeBin/envelopeValue (no edit to cli); move the instruction text to src/lib/agent/instructions/doc-extractor.md and register it; one guarded `await pollDocuments(...)` at the end of runSync in src/lib/integrations/run.ts; map adapter.ts to planner-judgment's categories (scholarship/deadline goals → Projects, milestones/todos → Tasks, profile facts → setProfile or its facts list).
Files: src/lib/documents/agent.ts, src/lib/documents/adapter.ts, src/lib/agent/instructions/doc-extractor.md, src/lib/agent/instructions/index.ts (registration only), src/lib/integrations/run.ts (one call), tests/documents/agent.test.ts, tests/documents/review.test.ts (mapping expectations).
Accept:
- AC-7.1 Given PLANNER_CLAUDE_BIN=fake-claude.mjs with a fixture envelope, when the production DocAgent runs, then it passes --model haiku|sonnet, the isolation flags and --json-schema, and returns the structured output.
- AC-7.2 Given runSync with a changed doc fixture, then pollDocuments runs once after the accounts; a docs failure does not change runSync's status or any linked account's status.
- AC-7.3 Given accepted items, then they land as planner-judgment's Projects/Tasks (per its schema) with doc link, and the planner sees them in its context.
Tests: tests/documents/agent.test.ts, tests/documents/review.test.ts
TDD: required
Verifier: independent (cross-process spawn)
Verify: scripts/verify.sh
Deps: 3, 4, 5, 6
Owns: src/lib/documents/**, src/lib/agent/instructions/doc-extractor.md, src/lib/agent/instructions/index.ts, src/lib/integrations/run.ts, tests/documents/**

### 8. Setup docs and env names — status: done (branch: gdocs-step8, batch: 3, commit 12c77cd)
Goal: docs/setup-google.md Docs section: enable Google Docs API, Google Drive API and Google Picker API; add drive.file in Data access; add redirect URI <APP_URL>/api/documents/google/callback to the OAuth client; create an API key restricted to the Picker API and HTTP referrer <APP_URL>/*; project number from the dashboard. .env.example: GOOGLE_PICKER_API_KEY=, GOOGLE_CLOUD_PROJECT_NUMBER= (no values).
Files: docs/setup-google.md, .env.example.
Accept:
- AC-8.1 Given the doc, then a "Google Docs import" section names the three APIs, the scope, the redirect URI, the restricted API key and both env names; .env.example has both names with empty values.
Tests: none
TDD: exempt (docs)
Verifier: standard
Verify: grep -c GOOGLE_PICKER_API_KEY .env.example docs/setup-google.md
Deps: 2
Owns: docs/setup-google.md, .env.example

## Batches
- Batch 1: step 1. Batch 2: steps 2, 4 (disjoint). Batch 3: steps 3, 8. Batch 4: step 5. Batch 5: step 6. Batch 6: step 7 (after PR #25 merges). Then Finish.

## Decisions
- No `--only` in scripts/verify.sh: targeted checks are `npm run -s typecheck && npm run -s lint && npx vitest run <files>`; full verify.sh at batch merges and Finish.
- Keep provenance in doc_items (own table) instead of ALTERing goals/todos, so planner-judgment's model change does not collide.
- Extraction runner injected (DocAgent) so steps 3-5 need no edit to src/lib/agent/**; production binding waits for PR #25's exports (step 7) instead of copying spawn/isolation code.
- Controller answers 2026-11-12: A1 separate drive.file-only grant with own callback (document the redirect URI in setup-google.md and the PR); A2 one-line additive edits to proxy.ts and nav-items.ts allowed; A3 sync hook + instructions registration after PR 25, guarded so a docs failure never fails runSync; A4 memory proposals now, profile at merge. D1/D8/D9 no longer pending.
- Batch 1 started: step 1 (lone step, runs in the supervisor worktree).
- Step 1 done: also touched tests/core/auth-migration.test.ts (seed rows for new tables; accepted). Store exports: upsertGrant, getGrant, setGrantStatus, updateGrantTokens, addDocument, listDocuments, getDocument, updateDocument, deleteDocument, createExtraction, latestExtraction, listReview, getItem, setItemDecision (types in src/lib/documents/types.ts). Verifier PASS; minor notes: no cross-user tests for grant setters; doc_items.document_id not schema-tied to extraction.
- Batch 2 started: steps 2 and 4 in parallel worktrees.
- Step 2 done: getDocsAccessToken(db,userId,linkedAccountId,{force?}) in docs-tokens.ts for step 3; picker-token sends no-store; callback does its own token exchange (no arctic) — accepted. Verifier minor: picker-token ownership check lacks provider='google' (harmless).
- Step 4 done: DocAgent type + extractDocument in extract.ts; extra tests/documents/extract-hardening.test.ts (accepted). Known limits: "today" = UTC date of now; deadline today/tomorrow keeps model milestones, not flagged. Follow-up for Finish: use user timezone (userTimezone from memory, read-only).
- Batch 2 merged at 00c62bd, verify.sh green (1055 tests). Worktrees removed. Branches gdocs-step2/gdocs-step4 left: hook blocks the kit deleting them (fully merged; owner may delete).
- Batch 3 started: steps 3 and 8.
- Step 3 done: pollDocuments(db, userId, {agent, now}) (step 7 run.ts call uses this); POST leaves modified_time null so the first poll extracts; failed extraction retried next poll; rate-limit 403 not marked lost. Unfixed nits: no test for docsFetch 401 retry.
- Batch 3 merged at 8c11d8e, verify.sh green (1068 tests). Worktrees removed. Batch 4: step 5 (lone, supervisor worktree).
- Step 5 done: review.ts getReview/decide (non-pending → 409, unknown item 404, bad shape 400); adapter applyItem/retractItem; todo update/delete SQL inside adapter (no todos helper). Open minors: rejected carry-over only from previous extraction; re-accepted changed profile_fact may duplicate a proposal; profile_fact target_id null. Batch 5: step 6 (lone).
- Step 6 done: proxy/nav one-line edits as allowed (A2). Supervisor check of review-desktop.png: a Changed item shows only the new values, no before → after, but the brief says re-reads "show a diff to approve" → follow-up 6b (getReview returns previous payload for changed items; UI shows before → after). Known minors left: paste field opens Picker on change (locked tests use fireEvent.change); sheet close button ~16px on phone (src/components/ui, out of scope); native confirm() for Remove.
- 6b done (commit 146a52d, RED 17ccdbf locked): getReview adds `previous` to changed items; panel shows "was …" struck-through lines; removed → "Remove from planner". Screenshots retaken and checked.
- Step 7 waits for PR #25 (planner-judgment) to merge: report blocked after:planner-judgment, `agent-kit.sh await gdocs`.
- Step 7 done (merge b50f38e: conflicts nav-items imports + auth-migration seed ids; RED 32f2cb5, GREEN 7eae584; verify.sh 1432 tests). sync-hook.test.ts changed after red only to encrypt fixture tokens (setup fix, assertions unchanged) — accepted. Todos use source 'agent' (todos lib has no 'docs'); source_ref `<docId>:<key>[:n]`; due_at 23:59 user tz; estimate default 60; milestone "today" now user-local. profile_fact stays memory proposal (profile has no free-form facts). Instruction .md files ship via next.config outputFileTracingIncludes.
- Finish fixes queued: drop the duplicate prompt constants in src/lib/documents/instructions.ts (single source = .md); time budget for the docs poll inside runSync so a slow agent can't hold sync for long.
- Step 7 verifier run blocked: the Finish orchestrator's worktree cleanup removed the verifier's worktree mid-run (my cleanup instruction). Step 7 ACs folded into the final whole-branch verifier.
- Finish review e80789d: reviewer + simplicity no blockers; fixes: single prompt source (.md, instructions.ts deleted), 4-min poll budget oldest-first, unreviewed new items no longer turn `same`, export-size 403 = failed extraction not lost, 30s Drive timeout. Locked extract.test.ts AC-4.3 got one setup line (seeded items marked accepted) because it encoded the bug — accepted.
- Finish fixes 40cc60c (RED 5d5d8a3): retracting a scholarship deletes undone milestone todos; web_url must be https docs/drive.google.com; re-adding a lost doc resets it. verify.sh 1445 tests green.
- Minors left (PR body): one doc can overshoot poll budget; failing docs retry each poll; review reads latestExtraction outside txn; pending-count N+1; duplicate refresh code in docs-tokens vs tokens; paste opens Picker on valid input; sheet close button small on phone; native confirm() for Remove.
- Step 8 done: setup-google.md section 10 + APIs/scope in sections 2/3; .env.example names. Minor: review-screen note repeated in section 10.
