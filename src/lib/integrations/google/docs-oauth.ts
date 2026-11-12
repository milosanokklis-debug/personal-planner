import { Google } from "arctic";
import { appRedirect } from "@/lib/auth/google";

export const DOCS_STATE_COOKIE = "docs_oauth_state";
export const DOCS_VERIFIER_COOKIE = "docs_oauth_verifier";
export const DOCS_ACCOUNT_COOKIE = "docs_oauth_account";
export const DOCS_COOKIE_MAX_AGE = 600;
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DOCS_SCOPES = ["openid", "email", DRIVE_FILE_SCOPE];

export function docsClient(): Google {
  return new Google(
    process.env.GOOGLE_CLIENT_ID ?? "",
    process.env.GOOGLE_CLIENT_SECRET ?? "",
    appRedirect("/api/documents/google/callback").toString(),
  );
}

export function docsAuthUrl(state: string, verifier: string, loginHint: string): URL {
  const url = docsClient().createAuthorizationURL(state, verifier, DOCS_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("login_hint", loginHint);
  return url;
}
