import { Google } from "arctic";

export const STATE_COOKIE = "google_oauth_state";
export const VERIFIER_COOKIE = "google_oauth_verifier";

/** The public address in production when APP_URL is unset; it sits behind Cloudflare Access (docs/web-full.md). */
export const DEFAULT_PUBLIC_URL = "https://ops.milovonklis.cc";

let warned = false;
/** APP_URL, checked lazily at request time (never at import/build time). */
export function appUrl(): URL {
  const raw = process.env.APP_URL;
  if (process.env.NODE_ENV === "production") {
    if (!raw) return new URL(DEFAULT_PUBLIC_URL);
    if (!raw.startsWith("https:") && !warned) {
      warned = true;
      console.warn("APP_URL is not https in production; auth cookies will not be Secure.");
    }
  }
  return new URL(raw || "http://localhost:3000");
}
export const appRedirect = (path: string) => new URL(path, appUrl());

export function googleClient(): Google {
  return new Google(
    process.env.GOOGLE_CLIENT_ID ?? "",
    process.env.GOOGLE_CLIENT_SECRET ?? "",
    appRedirect("/api/auth/google/callback").toString(),
  );
}

export function isAllowedEmail(email: string): boolean {
  const list = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}
