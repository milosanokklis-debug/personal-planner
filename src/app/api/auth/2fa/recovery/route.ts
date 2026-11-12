import { consumeRecoveryCode } from "@/lib/auth/recovery";
import { verifySecondFactor } from "../_factor";

export const POST = (req: Request) => verifySecondFactor(req, consumeRecoveryCode);
