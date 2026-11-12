import { appUrl } from "@/lib/auth/google";
import { getSession, type Session } from "@/lib/auth/session";

/** CSRF rule: Origin must equal APP_URL; if absent, Sec-Fetch-Site must be same-origin. */
export function originOk(req: Request): boolean {
  const o = req.headers.get("origin");
  if (o !== null) return o === appUrl().origin;
  return req.headers.get("sec-fetch-site") === "same-origin";
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** POST guard for 2FA routes: Origin rule (403), then a signed-in session of any MFA state (401). */
export async function guardPost(req: Request): Promise<Session | Response> {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  return (await getSession()) ?? json({ error: "unauthorized" }, 401);
}
