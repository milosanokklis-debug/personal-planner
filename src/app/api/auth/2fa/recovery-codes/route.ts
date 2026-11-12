import { verifySecondFactor } from "../_factor";
import { replaceRecoveryCodes } from "@/lib/auth/recovery";
import { consumeCode } from "@/lib/auth/totp";

/** Regenerating recovery codes needs a fresh TOTP code (same replay/lockout rules as /verify). */
export async function POST(req: Request) {
  return verifySecondFactor(req, consumeCode, (userId) => ({ recoveryCodes: replaceRecoveryCodes(userId) }),
    (code) => typeof code === "string" && /^\d{6}$/.test(code));
}
