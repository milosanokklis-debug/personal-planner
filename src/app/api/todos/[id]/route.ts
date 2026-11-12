import { json } from "@/lib/auth/origin";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(_req: Request, { params }: Ctx) {
  await params;
  return json({ error: "not implemented" }, 501);
}
