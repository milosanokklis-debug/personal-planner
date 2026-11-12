import { Google } from "arctic";
import { appRedirect } from "@/lib/auth/google";

export const LINK_STATE_COOKIE = "link_oauth_state";
export const LINK_VERIFIER_COOKIE = "link_oauth_verifier";
export const LINK_COOKIE_MAX_AGE = 600;

const G = "https://www.googleapis.com/auth/";
export const GOOGLE_REQUIRED_SCOPES = [`${G}gmail.readonly`, `${G}calendar.readonly`, `${G}calendar.events`];
export const GOOGLE_LINK_SCOPES = ["openid", "email", ...GOOGLE_REQUIRED_SCOPES];

export function linkClient(): Google {
  return new Google(
    process.env.GOOGLE_CLIENT_ID ?? "",
    process.env.GOOGLE_CLIENT_SECRET ?? "",
    appRedirect("/api/integrations/google/callback").toString(),
  );
}

export function linkAuthUrl(state: string, verifier: string): URL {
  const url = linkClient().createAuthorizationURL(state, verifier, GOOGLE_LINK_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  return url;
}
