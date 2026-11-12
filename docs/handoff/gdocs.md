# gdocs — import Google Docs (goals, scholarships, plans) and schedule them

## Idea (owner's words)
"I want to be able to insert google documents with goals and scholarships and such and it schedule those out. The more information it has on the user the more accuratly it should be able ot descide for the user."

## This part
- Add a "Documents" section (Goals page tab or Accounts page) where the user picks Google Docs from any linked Google account using the Google Picker, with the non-sensitive `https://www.googleapis.com/auth/drive.file` scope (only files the user picks; avoids restricted Drive scopes). Request it incrementally (only when the user first adds a document), per linked account. Also accept a pasted Docs link, which opens the Picker preselected/validated.
- Read the picked Doc's text via the Docs API (or Drive export as text/plain) and re-read it each poll if `modifiedTime` changed (incremental, like the rest of sync).
- Extraction (Haiku via the existing CLI runner, Sonnet to reconcile): from the doc, pull goals, scholarships/applications with deadlines and requirements (essays, recommendation letters, transcripts), recurring commitments and preferences. Show a review screen: each extracted item with what it becomes (goal, to-do with due date, or profile fact) and accept/edit/reject. Nothing is added without the user's OK the first time; later re-reads show a diff to approve.
- Accepted items become normal goals/to-dos/profile facts tagged with source doc + link, so the planner schedules them (e.g. a scholarship deadline becomes milestones: draft essay, ask for letters, submit — spread before the deadline).
- Docs: update docs/setup-google.md (enable Google Docs API and Google Picker API, add the drive.file scope in Data access, an API key for the Picker restricted to the site's domain) and env example names (no values).
- Tests with recorded fixtures: picker callback stores file ids; changed modifiedTime triggers re-extraction; extraction review → accepted items become goals/to-dos with links; unchanged docs are skipped.

## Done means
With fixtures, adding a doc produces a reviewable list of goals/scholarship milestones, accepting them creates scheduled-ready goals and to-dos with links back to the doc, edits to the doc show as a diff on the next poll; verify.sh green; screenshots at desktop and phone width.

Owns: src/lib/integrations/google/docs*, src/lib/documents/**, src/app/api/documents/**, src/app/(app)/documents/** (or the Goals tab), src/components/documents/**, migrations prefixed docs-*, docs/setup-google.md (Docs section only)
After: auth-simplify, planner-judgment
Mode: pr
Tier: opus — new OAuth scope, Picker integration and extraction review flow
