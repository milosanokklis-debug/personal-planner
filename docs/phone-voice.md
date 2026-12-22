# Phone hands-free voice: test script

The owner's step-by-step check of the hands-free screen at `/ops/voice` on an Android phone with Chrome
(section 1 also covers installing on an iPhone).
Do the sections in order. Each step names what you should see; note any step that does not match.

The spoken words the screen knows:

| Say | What happens |
|---|---|
| "send that" / "enter that" (at the end) | sends what you said since the last send, with a beep |
| "scratch that" | clears what you said, sends nothing |
| "stop listening" | turns hands-free off |
| "switch to work" / "on hub" / "personal: ..." | changes the lane (and sends the rest, if any) |
| "back to concierge" / "concierge, take over" | opens the Concierge at once, no "send that" needed; nothing is sent |
| "which lane" | says the current lane |
| "repeat that" / "stop talking" / "read more" | replays, stops or continues the last spoken reply |

## 1. Install the app

### Android (Chrome)

1. Open the live planner site in Chrome and sign in.
   Expected: the planner loads normally.
2. Chrome menu (three dots) -> **Install app** (it may sit under **Add to home screen**).
   Expected: Chrome offers to install "Golem"; the Golem icon lands on the home screen.
3. Open Golem from the home screen.
   Expected: full screen with no address bar, on the Voice screen: "Lane: Personal console", the big status line
   says **Hands-free off**, and **Open work mode** leads to the rest of the hub.

### iPhone (Safari)

1. Open the live planner site in Safari and sign in.
2. **Share** button -> **Add to Home Screen** -> **Add**.
   Expected: the name is "Golem" with the Golem icon.
3. Open Golem from the home screen. Sign in once more if asked (the home-screen app can keep its own cookies).
   Expected: full screen with no Safari bars, on the Voice screen. The top and bottom of the page are clear of the
   notch and the home indicator. If it says there is no speech recognition, use **Open work mode**.

### If the icon is missing or Install app is not offered

Only then: the phone may be fetching the install files without your Cloudflare Access login.

1. Cloudflare Zero Trust -> **Access** -> **Applications** -> add a **Self-hosted** application for exactly these
   paths on the site's hostname:
   `/manifest.webmanifest`, `/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/maskable-512.png`,
   `/apple-icon.png`
2. Give it one policy: action **Bypass**, include **Everyone**. Never bypass the whole hostname, `/ops` or `/api`.
3. Remove the old home-screen icon, reload the site and install again.

## 2. Hands-free toggle

1. Tap the **Hands-free** box.
   Expected: Chrome asks for the microphone the first time; allow it. The status line says **Listening**.
2. Leave the phone on the table for two minutes without touching it.
   Expected: the screen stays on (wake lock) and the status line stays **Listening**.
3. Tap **Hands-free** again.
   Expected: **Hands-free off**; the screen goes back to sleeping on its normal timeout.
4. Turn hands-free on and say "stop listening".
   Expected: **Hands-free off**.

## 3. Auto-start from the home screen

1. Tick **Turn on automatically when opened from the home screen (this device)**.
2. Close the app (swipe it away), then open Golem from the home screen.
   Expected: hands-free turns on by itself: **Listening**. Chrome may refuse the mic without a tap: then the
   status line says **Mic stopped** with a **Restart mic** button; one tap gives **Listening**. Both count as a pass.
3. Open `/ops/voice` in a normal Chrome tab (not the installed app).
   Expected: **Hands-free off**; the setting only acts in the home-screen app.
4. Untick the box, close the app and open it again from the home screen.
   Expected: **Hands-free off**.
5. Open the app on a second device (or another browser).
   Expected: the box is unticked there; the setting is per device.

## 4. Lane switching

1. With hands-free on, say "which lane".
   Expected: the status line shows **Speaking** and the phone says "Personal console".
2. Say "switch to work".
   Expected: the lane line changes to "Work console" and the phone says it; nothing is sent.
3. Say "on hub", then "which lane".
   Expected: "Hub console" on screen and spoken.
4. Say "personal: remind me to call the dentist send that".
   Expected: the lane line changes to "Personal console", the status line says **Sending to personal**, and the
   message appears in the Personal console on the desktop.
5. Say "what time is it send that" without naming a lane.
   Expected: it goes to the Personal console again (the lane is sticky).

## 5. Send, scratch and stop

1. Say "buy milk".
   Expected: the status line shows **Heard "buy milk"**.
2. Say "and eggs send that".
   Expected: a beep, **Sending to personal**, and "buy milk and eggs" appears once in the Personal console.
3. Say "this is a mistake", then "scratch that".
   Expected: the heard text clears back to **Listening**; nothing is sent.
4. Say "send that" with nothing heard.
   Expected: nothing is sent.
5. Say "stop listening".
   Expected: **Hands-free off**.

## 6. Spoken replies

1. Hands-free on, say "work: what is on the board send that".
   Expected: **Sending to work**, then when the Work console answers (within two minutes) the status line shows
   **Speaking** and the phone reads the reply, starting "Work console: ...". The mic is off while it speaks, so it
   does not hear itself.
2. When it finishes, say "repeat that send that".
   Expected: it reads the same reply again; nothing is sent to a console.
3. Ask something with a long answer, then say "read more send that" after it stops.
   Expected: it reads the next part; at the end it says "Nothing more." or stops.
4. Say "stop talking send that" after a reply.
   Expected: nothing is sent and the status line stays **Listening**. Known limit: the mic is off while the phone
   speaks, so "stop talking" is not heard during a reply; to cut a reply short, tap **Hands-free** off.

## 7. Noise and restart checks

1. Turn on a TV or music at normal volume, hands-free on, and wait one minute without speaking.
   Expected: nothing is sent by itself; stray words may show as **Heard "..."** until you say "scratch that".
2. In the noise, say "hub: noise test send that" clearly.
   Expected: it arrives in the Hub console as "noise test" (small word errors are fine).
3. Lock the phone for ten seconds, unlock it and come back to the app.
   Expected: **Listening** again and the screen kept awake again (the wake lock is re-taken).
4. Switch to another app for a minute, then back.
   Expected: **Listening**, or **Mic stopped** with **Restart mic**; one tap gives **Listening**.
5. Turn on airplane mode while hands-free is on, wait 30 seconds, turn it off.
   Expected: **Mic stopped** may show; **Restart mic** brings back **Listening**.
6. Phone settings -> Apps -> Chrome -> Permissions -> Microphone: deny. Open the app, turn hands-free on.
   Expected: **Mic stopped** with **Restart mic**; it never loops. Allow the mic again afterwards.

## 8. Phone notifications

Needs the six `FIREBASE_WEB_*` settings on the website (see `docs/ops-web.md`) and `FCM_SERVICE_ACCOUNT` on the hub.

1. In the installed app open Ops settings. Under **Phone notifications**, tap **Turn on** and allow notifications.
   Expected: the note says **On for this device.**
2. Put the app in the background (home screen). On the desktop, send a message to the Personal console.
   Expected: within about a minute of the reply, **Personal console replied** with the start of the reply.
3. Tap the notification.
   Expected: the app opens on `/ops/voice`.
4. Raise a HELPMEE on a personal job (a builder's owner question).
   Expected: **Personal job needs you** with the question; a tap opens that job.
5. Send a message to the Work console.
   Expected: **Work console replied** with no text.
6. Back in Ops settings, tap **Turn off**, then send another console message.
   Expected: no notification.
7. If **Turn on** never finishes, Cloudflare Access may be blocking `/sw.js`. Note it for the owner.

