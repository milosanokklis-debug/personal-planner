// STUB (red phase): real implementation lands in step 4 green.
import type { Db } from "@/lib/db";
import type { DocAgent } from "./extract";

export const AUTOFILL_FILE_ID = "autofill";
export const AUTOFILL_THROTTLE_MS = 6 * 60 * 60 * 1000;

export function buildAutofillContext(_db: Db, _userId: string, _now: Date): { json: string; hash: string } {
  return { json: "", hash: "" };
}

export async function proposeAutofill(
  _db: Db,
  _userId: string,
  _opts: { agent: DocAgent; now: Date; force?: boolean },
): Promise<{ ok: boolean; skipped?: boolean; extractionId?: string; error?: string }> {
  return { ok: false, error: "not implemented" };
}

export async function runAutofillIfDue(
  _db: Db,
  _userId: string,
  _now: Date,
  _opts: { agent: DocAgent; force?: boolean },
): Promise<{ ran: boolean }> {
  return { ran: false };
}
