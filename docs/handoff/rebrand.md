# rebrand — rename the site to "Golem Planner"

## Idea (owner's words)
"Can you quickly rebrand the site to Golem Planner"

## This part
- Replace the current app name with **Golem Planner** everywhere a user can see it: page titles and `<title>`/metadata, the sidebar/header logo text, sign-in and 2FA screens, empty states, emails or notices, the PWA/web manifest if any, favicon alt text, and the "Planner" wording where it names the product (not the generic word "planner" in ordinary sentences).
- Update docs and README to the new name, including docs/setup-google.md's suggested app name for the Google Auth Platform Branding step (tell the owner there to set the Google app name to "Golem Planner").
- Keep the dedicated Google calendar the app creates working: do NOT rename the existing "Planner" calendar lookup in a way that makes already-linked accounts create a second calendar. If renaming its display name, find the existing calendar by its stored id first, or leave the calendar name unchanged and say so in the PR.
- Do not rename the repo, package directories, database files, env var names, cookie names or routes; this is a visible-text rebrand only.
- Keep the Northlane styling; a simple wordmark is fine, no new logo art required.
- Update any tests and snapshots that assert the old name.

## Done means
No user-visible old product name remains (grep the old name across src/, docs/, README); pages show "Golem Planner"; existing linked accounts keep using their existing Planner calendar; verify.sh green; screenshots of the sign-in page and the main calendar page at desktop and phone width in the PR.

Owns: any file whose user-visible text or docs mention the product name, src/app/layout.tsx, src/app/**/metadata, public/manifest*, README.md, docs/**
After: none
Mode: pr
Tier: sonnet — mechanical text rebrand
