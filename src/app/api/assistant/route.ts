import { randomUUID } from "node:crypto";
import { assistantEnabled, backend, cliAsks, getModel, history, loadHistory, monthSpend, reserveSlot, MAX_MESSAGE } from "@/lib/agent/assistant";
import { applyActions, etDate, parseModelText } from "@/lib/agent/assistant/actions";
import { callAssistantModel } from "@/lib/agent/assistant/chat";
import { runPlanner } from "@/lib/planner";
import { scheduleReplan } from "@/lib/triage/replan";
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
  const body = await readCappedBody(req);
  if (body instanceof Response) return body;
  const message = body.message;
  if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE) return json({ error: "Invalid message" }, 400);
  const db = getDb();
  const model = body.model === "haiku" || body.model === "sonnet" ? body.model : getModel(db, user.id);
  const slot = reserveSlot(db, user.id);
  if (!slot) return json({ error: "Too many requests" }, 429);
  let text: string | null = null;
  try {
    text = await callAssistantModel({ userId: user.id, message, model, history: loadHistory(db, user.id).slice(-20) });
  } catch {
    text = null;
  }
  if (text === null) {
    slot.finish(false);
    return json({ error: "Assistant unavailable" }, 502);
  }

  const parsed = parseModelText(text);
  const result = applyActions(db, user.id, parsed.actions);
  let reply = parsed.reply;
  if (result.rejected.length) {
    reply += `\n\nI could not apply ${result.rejected.length} change${result.rejected.length > 1 ? "s" : ""}: ${result.rejected.map((r) => `${r.type} (${r.reason})`).join("; ")}.`;
  }

  let sessions: unknown[] = [];
  if (result.days.length) {
    try {
      await replan(user, result.days);
      const lo = new Date(Date.parse(`${result.days[0]}T00:00:00Z`) - 36 * 3600_000).toISOString();
      const hi = new Date(Date.parse(`${result.days[result.days.length - 1]}T00:00:00Z`) + 60 * 3600_000).toISOString();
      const want = new Set(result.days);
      sessions = (
        db
          .prepare(`SELECT id, title, "start", "end", status, locked, category FROM planned_sessions WHERE user_id=? AND "start">=? AND "start"<=? ORDER BY "start"`)
          .all(user.id, lo, hi) as { start: string }[]
      ).filter((s) => want.has(etDate(new Date(s.start))));
    } catch {
      reply += "\n\nThe changes were saved, but replanning your schedule failed.";
    }
  }

  const ins = db.prepare("INSERT INTO assistant_messages(id,user_id,role,content,actions,created_at) VALUES(?,?,?,?,?,?)");
  const t0 = Date.now();
  ins.run(randomUUID(), user.id, "user", message, null, new Date(t0).toISOString());
  slot.finish(true);
  ins.run(randomUUID(), user.id, "assistant", reply, JSON.stringify({ applied: result.applied, rejected: result.rejected }), new Date(t0 + 1).toISOString());
  return json({ reply, applied: result.applied, rejected: result.rejected, sessions });
}

/** Replans just these dates now (awaited, so the response carries the new sessions); queues when a scheduler run is active. */
async function replan(user: { id: string; email: string }, days: string[]): Promise<void> {
  const db = getDb();
  const busy = db
    .prepare("SELECT 1 FROM agent_runs WHERE user_id=? AND status='running' AND started_at > ?")
    .get(user.id, new Date(Date.now() - 30 * 60_000).toISOString());
  if (busy) return scheduleReplan(user, days);
  const id = randomUUID();
  const now = new Date();
  db.prepare(`INSERT INTO agent_runs(id,user_id,kind,"trigger",status,started_at) VALUES(?,?,'scheduled','manual','running',?)`).run(id, user.id, now.toISOString());
  let status = "error";
  let summary: unknown = {};
  try {
    const r = await runPlanner(user, { runId: id, trigger: "manual", now, db }, { days });
    status = r.status === "error" ? "error" : "ok";
    summary = { planner: r };
  } catch (e) {
    summary = { error: e instanceof Error ? e.message : String(e) };
  } finally {
    const end = new Date().toISOString();
    db.prepare("UPDATE agent_runs SET status=?, finished_at=?, summary=?, updated_at=? WHERE id=?").run(status, end, JSON.stringify(summary), end, id);
  }
}
