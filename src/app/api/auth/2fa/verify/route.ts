import { consumeCode } from "@/lib/auth/totp";
import { verifySecondFactor } from "../_factor";

export const POST = (req: Request) => verifySecondFactor(req, consumeCode);
