import { appUrl } from "@/lib/auth/google";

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
