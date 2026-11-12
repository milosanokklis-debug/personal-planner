# auth-simplify — Google-only sign-in, any linked account opens the same portal, privacy/terms pages

## Idea (owner's words)
"I want to remove the TFA from the app itself, google should be enough authentication."
"I want to be able to sign into several different google accounts to connect to the same calendar ... if I sign in with my work, my school, or my personal it all enters the same portal"
"how do I get it out of developer mode ... (i think I need a privacy policy and such)"

## This part
1. Remove the app's own 2FA (owner decision, reverses the earlier TOTP requirement):
   - Sign-in is Google OAuth + allowlist only. After the Google callback, create the session directly; no TOTP setup/challenge, no recovery codes.
   - Remove TOTP pages, API routes, UI and settings entries; add a forward-only migration (prefix `auth-`) that drops or ignores the TOTP/recovery-code tables/columns safely (no data loss for other tables).
   - Keep the long-lived session: signed httpOnly session cookie, 30 days, sliding renewal, and a "Signed-in devices" list in settings where sessions can be revoked. Keep `getSession()` re-checking that the user is still allowed on every request.
2. Sign in with any linked Google account → same user:
   - On the Google sign-in callback, resolve the user by: (a) a linked Google account whose Google subject id (`sub`) matches, else (b) a user whose sign-in email matches. Match on `sub`, not email alone.
   - Allowed if the email is in ALLOWED_EMAILS **or** the Google account is already linked to an existing user (linking requires already being signed in, so this is safe). An unknown, unlinked, unallowed account is still rejected with `not_allowed`.
   - Never create a second user for an account that is linked to an existing one. Signing in with a linked account must not alter that account's stored sync tokens unless the callback returns new ones for the same `sub` (then update them, encrypted).
   - Accounts page: a line on each linked Google account saying "You can also sign in with this account."
   - Tests: sign in via primary email; via a linked secondary account → same user id; unlinked unknown account rejected; removed-from-allowlist primary still logged out but linked secondary… → document the chosen rule (recommended: a linked account's access follows its owner user's allowed status).
3. Public pages for Google's publishing/verification forms: `/privacy` and `/terms` (static, no sign-in, plain language: single-owner self-hosted app, read-only Gmail, Calendar read plus writes only to its own "Golem Planner"/"Planner" calendar, data stays on the owner's server, tokens encrypted, how to revoke, contact = owner's support email from an env var, no data sold/shared, Google API Services User Data Policy / Limited Use statement). Add a small "/" homepage-safe link to both on the sign-in page footer.
4. Docs: update docs/setup-google.md and docs/architecture.md: no app 2FA; recommend turning on Google 2-Step Verification for every account; how to publish the app ("In production"); that publishing does not require verification for personal use (unverified warning + ~100-user cap remain); that verification for the restricted gmail.readonly scope needs privacy policy, homepage, domain verification and a paid third-party security assessment, so it is not recommended here; that school/work Workspace admins may block unverified apps (use the ICS fallback); where to paste the `/privacy` and `/terms` URLs in Branding.

## Done means
Sign-in works with Google only; signing in with any linked Google account lands in the same portal (tests prove same user id); 2FA code paths and pages are gone; /privacy and /terms render signed-out; verify.sh green; screenshots of sign-in, privacy, and accounts pages at desktop and phone width.

Owns: src/lib/auth/**, src/app/api/auth/**, src/app/(auth)/**, src/app/(app)/settings/**, src/app/privacy/**, src/app/terms/**, src/middleware.ts, tests/core/auth*, migrations prefixed auth-*, docs/setup-google.md, docs/architecture.md, plus the small "you can also sign in with this account" line in src/app/(app)/accounts/**
After: none
Mode: pr
Tier: opus — security-sensitive sign-in and account-identity changes
