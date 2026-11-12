# Set up Canvas and the academic calendar

## 1. Calendar Feed URL (main method)

1. Sign in to Canvas, for example https://school.instructure.com.
2. Open **Calendar**.
3. Click **Calendar Feed** (bottom right of the sidebar).
4. Copy the URL.
5. Paste it on the Accounts page in the app.

This pulls your assignments and events with due dates. The URL is a secret. It is stored encrypted with `TOKEN_ENCRYPTION_KEY`.

If the feed URL leaks, remove the feed in the app and ask your school or Canvas support to reset it.

## 2. Access token (optional, richer data)

Add this if you want more than the feed.

1. In Canvas, open **Account**, then **Settings**.
2. Under Approved Integrations, click **+ New Access Token**.
3. Enter a purpose (for example "Planner"). Set an expiry date if you like.
4. Copy the token now. Canvas shows it once.
5. On the Accounts page, enter the base URL and the token. The base URL starts with `https://`, has no trailing slash, and has no `/api/v1`, for example `https://school.instructure.com`.

The token pulls:
- Courses
- Assignments with due dates
- Planner items
- Calendar events

If the token expires, make a new one and paste it again. To revoke it, open Account, Settings in Canvas and delete the token, then remove it in the app. The token is stored encrypted.

Some schools turn off student tokens. Then use the feed URL only.

## 3. Academic calendar

1. Find your college's academic calendar.
2. If the college publishes a page with a calendar link, paste it on the Accounts page. If it does not work, use the ICS URL or enter the key dates by hand (terms, breaks, finals).
