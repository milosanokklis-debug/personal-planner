import { Google } from "arctic";

export const STATE_COOKIE = "google_oauth_state";
export const VERIFIER_COOKIE = "google_oauth_verifier";

export function appUrl(): URL {
  return new URL(process.env.APP_URL ?? "http://localhost:3000");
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
