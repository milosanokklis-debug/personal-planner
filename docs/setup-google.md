# Set up Google

Sign-in and sync both use one Google OAuth web client. You make it once.

## 1. Create a Cloud project

1. Open https://console.cloud.google.com.
2. Create a new project, or pick one you own.

## 2. Turn on the APIs

1. Go to APIs & Services, then Library.
2. Enable **Gmail API**.
3. Enable **Google Calendar API**.

## 3. Set up Google Auth Platform

1. Open Google Auth Platform.
2. **Branding**: set an app name and your support email (you@example.com).
   Set the app name to "Golem Planner". The calendar the app creates in your account keeps the name "Planner".
3. **Audience**: choose **External**.
4. **Data access**: add these scopes:
   - `openid`
   - `email`
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/calendar.events`
5. On Audience, set the publishing status to **In production**.

Do not leave it in Testing. In Testing mode, refresh tokens expire after 7 days and sync stops.

`gmail.readonly` is a restricted scope. An unverified app in production is capped at about 100 users.

Gmail is read-only. The app only writes to a calendar it creates, named "Planner". That is the app's behavior, not a scope limit: `calendar.events` can write to all calendars.

### The "Google hasn't verified this app" warning

You will see this because the app is not verified. It is your own app, so this is expected. It shows again for each linked account.

1. On the warning page, click **Advanced**.
2. Click **Go to (app name) (unsafe)**.
3. Approve the scopes.

## 4. Create the OAuth client

1. Go to Clients, then Create client.
2. Type: **Web application**.
3. Under Authorized redirect URIs, add BOTH URIs for every `APP_URL` you use.

   Local:
   - `http://localhost:3000/api/auth/google/callback`
   - `http://localhost:3000/api/integrations/google/callback`

   Server:
   - `https://planner.example.com/api/auth/google/callback`
   - `https://planner.example.com/api/integrations/google/callback`

4. Save. Copy the client ID and secret.

The first URI is for login. The second is for linking accounts.

## 5. Set env vars

```
APP_URL=https://planner.example.com
GOOGLE_CLIENT_ID=YOUR_CLIENT_ID
GOOGLE_CLIENT_SECRET=YOUR_CLIENT_SECRET
# openssl rand -base64 32
TOKEN_ENCRYPTION_KEY=YOUR_KEY
ALLOWED_EMAILS=you@example.com
```

`APP_URL` must match the redirect URIs exactly. Restart the app after changes. Tokens are stored encrypted with `TOKEN_ENCRYPTION_KEY`.

## 6. Link accounts

1. Open the Accounts page.
2. Click **Connect Google** and approve the scopes. Once an account is linked, the button reads **Connect another Google account**.
3. Repeat for each account. You can link several, including Workspace accounts.

If a linked account shows **Needs reconnect**, click **Reconnect** on its card.

## 7. If a Workspace admin blocks the app

Use the calendar's secret iCal address instead. This gives calendar events only, not Gmail. For that account it also gives no writes to the Planner calendar.

1. Open Google Calendar on the web.
2. Settings, then click the calendar in the left list.
3. Open **Integrate calendar**.
4. Copy **Secret address in iCal format**.
5. On the Accounts page, click **Add calendar feed** and paste it into **Calendar address (ICS URL)**.

Treat this URL like a password. Anyone with it can read the calendar.

Some admins also disable external sharing of secret addresses. If that blocks this too, enter events by hand as a last resort.

## 8. Revoke access

1. Open https://myaccount.google.com/permissions.
2. Pick the app and choose **Delete all connections**.
3. In the app, click **Unlink** on the account's card on the Accounts page, then confirm **Unlink**.

For the iCal fallback, reset the secret address in Google Calendar and click **Unlink** on the feed's card in the app.
