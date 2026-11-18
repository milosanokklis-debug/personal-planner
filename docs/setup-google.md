# Set up Google

Sign-in and sync both use one Google OAuth web client. You make it once.

## 1. Create a Cloud project

1. Open https://console.cloud.google.com.
2. Create a new project, or pick one you own.

## 2. Turn on the APIs

1. Go to APIs & Services, then Library.
2. Enable **Gmail API**.
3. Enable **Google Calendar API**.
4. Enable **Google Drive API**, **Google Docs API** and **Google Picker API** for Google Docs import (section 10).

## 3. Set up Google Auth Platform

1. Open Google Auth Platform.
2. **Branding**: set an app name and your support email (you@example.com).
   Set the app name to "Golem Planner". The app writes planned sessions to a calendar named "Planner" that you create by hand (section 11).
   Under **Authorized domains**, add your app's domain. Paste these three URLs into the matching fields:
   - Application home page: `<APP_URL>` (for example `https://planner.example.com`)
   - Application privacy policy link: `<APP_URL>/privacy`
   - Application terms of service link: `<APP_URL>/terms`

   Both pages are public and need no sign-in.
3. **Audience**: choose **External**.
4. **Data access**: add these scopes:
   - `openid`
   - `email`
   - `profile`
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/drive.file` (non-sensitive. The app asks for it only when you add a Google Doc, see section 10.)
5. Move the app to production: open **Audience**, click **Publish app**, then confirm. The status reads **In production**.

Do not leave it in Testing. In Testing mode, refresh tokens expire after 7 days and sync stops.

### Publishing and verification

Publishing needs no Google verification for personal use. Two limits remain: the "Google hasn't verified this app" warning, and a cap of about 100 users.

`gmail.readonly` is a restricted scope. Verifying for it needs a privacy policy, a homepage, domain verification and a paid third-party security assessment. That is not worth it for a personal planner, so this guide does not recommend it.

School and work Workspace admins may block unverified apps. If so, use the ICS fallback in section 8.

Gmail is read-only. The app only writes to a calendar named "Planner" (see section 11). That is the app's behavior, not a scope limit: `calendar.events` can write to all calendars.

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
# Optional. Shown on /privacy and /terms.
SUPPORT_EMAIL=you@example.com
```

`APP_URL` must match the redirect URIs exactly. Restart the app after changes. Tokens are stored encrypted with `TOKEN_ENCRYPTION_KEY`.

## 6. Sign-in and security

Sign-in is Google OAuth plus `ALLOWED_EMAILS`. The app has no 2FA of its own (removed). Turn on Google 2-Step Verification on every Google account you use.

A session lasts 30 days and slides while you use it. It ends after 90 days at most. Open Settings > Security to see signed-in devices and revoke any of them.

Linked accounts can sign you in. If you sign in with a linked Google account, the app finds the owner user who linked it. This works only while the owner's primary email is in `ALLOWED_EMAILS`. The app never matches by email alone. If two users claim the same Google account, sign-in fails.

## 7. Link accounts

1. Open the Accounts page.
2. Click **Connect Google** and approve the scopes. Once an account is linked, the button reads **Connect another Google account**.
3. Repeat for each account. You can link several, including Workspace accounts.

If a linked account shows **Needs reconnect**, click **Reconnect** on its card.

## 8. If a Workspace admin blocks the app

Use the calendar's secret iCal address instead. This gives calendar events only, not Gmail. For that account it also gives no writes to the Planner calendar.

1. Open Google Calendar on the web.
2. Settings, then click the calendar in the left list.
3. Open **Integrate calendar**.
4. Copy **Secret address in iCal format**.
5. On the Accounts page, click **Add calendar feed** and paste it into **Calendar address (ICS URL)**.

Treat this URL like a password. Anyone with it can read the calendar.

Some admins also disable external sharing of secret addresses. If that blocks this too, enter events by hand as a last resort.

## 9. Revoke access

1. Open https://myaccount.google.com/permissions.
2. Pick the app and choose **Delete all connections**.
3. In the app, click **Unlink** on the account's card on the Accounts page, then confirm **Unlink**.

For the iCal fallback, reset the secret address in Google Calendar and click **Unlink** on the feed's card in the app.

## 10. Google Docs import

The Documents page lets you pick Google Docs with the Google Picker. The app extracts items from them. Extracted items wait on a review screen until you accept them.

Each linked Google account gets its own grant. The app asks for `drive.file` the first time you add a document for that account. It gives access only to the files you pick.

Google Sheets you pick work with the same `drive.file` grant, so no extra scope or consent is needed.

### Set up

1. Open your Cloud project at https://console.cloud.google.com.
2. Go to APIs & Services, then Library.
3. Enable **Google Drive API**, **Google Docs API** and **Google Picker API**.
4. Go to APIs & Services, then Credentials. Open the OAuth web client from section 4.
5. Under Authorized redirect URIs, add the URI for your `APP_URL`:
   - Local: `http://localhost:3000/api/documents/google/callback`
   - Server: `https://planner.example.com/api/documents/google/callback`
6. Save.
7. Go to Credentials, then click **Create credentials** and choose **API key**.
8. Open the new key. Under API restrictions, choose **Restrict key** and select **Google Picker API**.
9. Under Application restrictions, choose **Websites**. Add `<APP_URL>/*` (for example `https://planner.example.com/*`).
10. Save. Copy the key.
11. Open the project dashboard or project settings. Copy the **Project number**. It is a number, not the project ID.

Add the values to your env:

```
GOOGLE_PICKER_API_KEY=YOUR_PICKER_API_KEY
GOOGLE_CLOUD_PROJECT_NUMBER=YOUR_PROJECT_NUMBER
```

Restart the app after changes.

### How syncing works

1. Each scheduled sync reads a picked document again only if its modified time changed.
2. Items from a document wait on the review screen until you accept them.

### Remove access

1. To stop the app reading a document, remove it on the Documents page.
2. To revoke the app's access to all files, open Google Account, then Security, then **Third-party access**. Pick the app and remove it.

## 11. Create the Planner calendar

The planner writes planned sessions to a calendar named exactly "Planner" on the planner host account. That is the linked Google account set as `plannerAccountId` in your settings. If none is set, it is the first active linked Google account.

With the current scopes (`calendar.readonly` and `calendar.events`), the app cannot create calendars. You create it by hand:

1. Open Google Calendar on the web, signed in to the planner host account.
2. In the left list, click **+** next to **Other calendars**, then **Create new calendar**.
3. Set the name to exactly `Planner`, then click **Create calendar**.

Until this calendar exists, plan runs log:

```
planner calendar write: error Planner calendar not found and cannot be created with the granted scopes: create a calendar named "Planner" in Google Calendar on the planner host account
```

That message appears only when Google returns HTTP 403 on the create call. Other create failures log `create calendar failed: HTTP <status>`.

When the calendar exists, the next plan run finds it and writes to it. You do not need to restart the app.
