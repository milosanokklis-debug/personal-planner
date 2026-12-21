/** The public Firebase web config for push, read from server env at request time (so an image built without it still works); null unless all six are set. */
export interface PushConfig { apiKey: string; authDomain: string; projectId: string; messagingSenderId: string; appId: string; vapidKey: string }

const VARS: Record<keyof PushConfig, string> = {
  apiKey: "FIREBASE_WEB_API_KEY",
  authDomain: "FIREBASE_WEB_AUTH_DOMAIN",
  projectId: "FIREBASE_WEB_PROJECT_ID",
  messagingSenderId: "FIREBASE_WEB_MESSAGING_SENDER_ID",
  appId: "FIREBASE_WEB_APP_ID",
  vapidKey: "FIREBASE_WEB_VAPID_KEY",
};

export function pushConfig(): PushConfig | null {
  const entries = Object.entries(VARS).map(([k, name]) => [k, process.env[name]?.trim()]);
  return entries.every(([, v]) => v) ? (Object.fromEntries(entries) as PushConfig) : null;
}
