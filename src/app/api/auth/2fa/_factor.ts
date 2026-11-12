import { headers } from "next/headers";
import { guardPost, json, readBody } from "@/lib/auth/origin";
import { markSessionVerified } from "@/lib/auth/session";
import { getCredential, isLocked, recordFailure, resetFailures } from "@/lib/auth/totp";
import { createTrustedDevice } from "@/lib/auth/trusted-devices";

/** Shared second-factor POST handler; `check` consumes the submitted code (TOTP or recovery). */
export async function verifySecondFactor(req: Request, check: (userId: string, code: string) => boolean,
  onSuccess?: (userId: string) => unknown,
  wellFormed?: (code: unknown) => boolean,
) {
  const s = await guardPost(req);
  if (s instanceof Response) return s;
  const body = await readBody(req);
  // No await between the lock check and recording a failure: parallel guesses cannot interleave.
  const cred = getCredential(s.userId);
  if (!cred?.confirmed_at) return json({ error: "invalid_code" }, 401);
  if (isLocked(cred)) return json({ error: "locked" }, 429);
  // Malformed input is a client error, not a guess: reject it without recording a failure.
  if (wellFormed && !wellFormed(body.code)) return json({ error: "invalid_request" }, 400);
  if (typeof body.code !== "string" || !check(s.userId, body.code)) {
    recordFailure(s.userId);
    return json({ error: "invalid_code" }, 401);
  }
  resetFailures(s.userId);
  if (onSuccess) return json(onSuccess(s.userId));
  markSessionVerified(s.id);
  if (body.trustDevice === true) await createTrustedDevice(s.userId, (await headers()).get("user-agent"));
  return json({ ok: true });
}
