import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { clearConversation } from "@/lib/ops/chat";

/** Clear chat: a fresh concierge conversation and an empty panel. Old messages are archived; hub jobs and questions are untouched. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ conversation_id: clearConversation(getDb(), user.id), messages: [] });
}
