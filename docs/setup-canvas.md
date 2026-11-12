# Set up Canvas and the academic calendar

## 1. Calendar Feed URL (main method)

1. Sign in to Canvas, for example https://school.instructure.com.
2. Open **Calendar**.
3. Click **Calendar Feed** (bottom right of the sidebar).
4. Copy the URL.
5. Paste it on the Accounts page in the app.

This pulls your assignments and events with due dates. The URL is a secret. It is stored encrypted with `TOKEN_ENCRYPTION_KEY`.

## 2. Access token (optional, richer data)

Add this if you want more than the feed.

1. In Canvas, open **Account**, then **Settings**.
2. Under Approved Integrations, click **+ New Access Token**.
3. Enter a purpose (for example "Planner"). Set an expiry date if you like.
4. Copy the token now. Canvas shows it once.
5. On the Accounts page, enter the base URL (`https://school.instructure.com`) and the token.

The token pulls:
- Courses
- Assignments with due dates
- Planner items
- Calendar events

If the token expires, make a new one and paste it again. To revoke it, open Account, Settings in Canvas and delete the token, then remove it in the app. The token is stored encrypted.

Some schools turn off student tokens. Then use the feed URL only.

## 3. Academic calendar

1. Find your college's academic calendar.
2. Paste its ICS URL on the Accounts page. A page URL works too.
3. If neither works, enter the key dates by hand (terms, breaks, finals).
