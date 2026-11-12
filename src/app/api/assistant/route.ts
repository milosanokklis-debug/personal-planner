import { chat, assistantEnabled, backend, cliAsks, getModel, history, monthSpend, reserveSlot, MAX_MESSAGE } from "@/lib/agent/assistant";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const db = getDb();
  return json({
    enabled: assistantEnabled(),
    backend: backend(),
    cliAsks: cliAsks(db, user.id),
    model: getModel(db, user.id),
    monthSpendUsd: monthSpend(db, user.id),
    history: history(db, user.id),
  });
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (!assistantEnabled()) return json({ error: "Assistant disabled", disabled: true }, 503);
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const body = raw;
  const message = body.message;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return json({ error: "Invalid message" }, 400);
  const db = getDb();
  const slot = reserveSlot(db, user.id);
  if (!slot) return json({ error: "Too many requests" }, 429);
  let out: Awaited<ReturnType<typeof chat>> = null;
  try {
    out = await chat(db, user.id, message);
  } finally {
    slot.finish(!!out);
  }
  if (!out) return json({ error: "Assistant unavailable" }, 502);
  return json(out);
}
