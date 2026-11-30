import type { Console, Lane } from "@ops-hub/client";
import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub, type PersonClient } from "./hub";
import { parseLane } from "./lane";

/** Server side of the lane console (hub contract v3.16): the browser calls /api/ops/console/*, never the hub. */
export const MAX_CONSOLE_TEXT = 20_000;

/** `after` from the query: absent is null, a non-negative integer is a seq, anything else is invalid. */
export function parseAfter(v: string | null): { ok: true; value: number | null } | { ok: false } {
  if (v === null) return { ok: true, value: null };
  return /^\d{1,15}$/.test(v) ? { ok: true, value: Number(v) } : { ok: false };
}

/** The owner's message, trimmed: 1 to 20,000 characters. */
export function validateConsoleText(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= MAX_CONSOLE_TEXT ? t : null;
}

type Ctx = { params: Promise<{ lane: string }> };

/**
 * Origin (for a POST), session, lane, then the request's own check (`invalid`: a 400 message or null), then the hub
 * calls. Each failure is the usual JSON error, and nothing reaches the hub before all checks pass.
 */
export async function consoleCall(
  req: Request,
  { params }: Ctx,
  fn: (c: PersonClient, lane: Lane) => Promise<unknown>,
  opts: { post?: boolean; status?: number; invalid?: string | null } = {},
): Promise<Response> {
  if (opts.post && !originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane((await params).lane);
  if (!lane) return json({ error: "not_found" }, 404);
  if (opts.invalid) return json({ error: opts.invalid }, 400);
  const r = await withHub((c) => fn(c, lane));
  return r.ok ? json(r.value, opts.status) : hubFailureResponse(r);
}

export type ConsoleSnapshot = { console: Console; messages: Awaited<ReturnType<PersonClient["consoleMessages"]>> };
