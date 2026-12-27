import { json } from "@/lib/auth/origin";

type Ctx = { params: Promise<{ id: string }> };

export const POST = async (_req: Request, _ctx: Ctx) => json({ error: "not_built" }, 501);
export const GET = POST;
