import { json } from "@/lib/auth/origin";

export async function POST(_req: Request) {
  return json({ error: "not implemented" }, 501);
}
