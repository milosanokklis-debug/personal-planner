import type { PushConfig } from "@/lib/ops/push-config";

/** The "Phone notifications" toggle's states; unsupported is a browser without notifications or a service worker. */
export type PushState = "off" | "on" | "blocked" | "not_configured" | "unsupported";

const KEY = "ops.push.token";
const ROUTE = "/api/ops/push";

async function send(method: "POST" | "DELETE", token: string) {
  const r = await fetch(ROUTE, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  if (!r.ok) throw new Error(`${method} ${ROUTE} failed: ${r.status}`);
}

/**
 * Firebase messaging bound to our own service worker (public/sw.js). getToken is called with it every time: without a
 * registration Firebase registers its own /firebase-messaging-sw.js, also in deleteToken.
 */
async function firebaseToken(config: PushConfig) {
  const [{ getApp, getApps, initializeApp }, fm] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  const { vapidKey, ...app } = config;
  const messaging = fm.getMessaging(getApps().length ? getApp() : initializeApp(app));
  const token = await fm.getToken(messaging, { vapidKey, serviceWorkerRegistration: await navigator.serviceWorker.ready });
  return { token, remove: () => fm.deleteToken(messaging) };
}

export async function pushStatus(): Promise<{ state: PushState; config: PushConfig | null }> {
  if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) return { state: "unsupported", config: null };
  const r = await fetch(ROUTE);
  if (!r.ok) throw new Error(`GET ${ROUTE} failed: ${r.status}`);
  const b = (await r.json()) as { configured: boolean; config?: PushConfig };
  if (!b.configured || !b.config) return { state: "not_configured", config: null };
  if (Notification.permission === "denied") return { state: "blocked", config: b.config };
  return { state: Notification.permission === "granted" && localStorage.getItem(KEY) ? "on" : "off", config: b.config };
}

/** Call straight from the click, so the permission prompt keeps the user gesture. */
export async function enablePush(config: PushConfig): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const { token } = await firebaseToken(config);
  await send("POST", token);
  localStorage.setItem(KEY, token);
  return "on";
}

export async function disablePush(config: PushConfig): Promise<PushState> {
  const stored = localStorage.getItem(KEY);
  if (stored) {
    await send("DELETE", stored);
    localStorage.removeItem(KEY);
    await (await firebaseToken(config)).remove();
  }
  return "off";
}
