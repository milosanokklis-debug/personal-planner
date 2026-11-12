import type { Db } from "@/lib/db";
import type { RunSync } from "@/lib/scheduler/contracts";
import { pollDocumentsSafe } from "@/lib/documents/poll";
import { syncAcademic } from "./academic";
import { syncCanvas } from "./canvas";
import { syncCalendars } from "./google/calendar";
import { syncGmail } from "./google/gmail";
import { DecryptError, TokenFailureError } from "./errors";
import { syncIcs } from "./ics-source";

type Acct = { id: string; provider: string; status: string | null; meta: string | null };
type Out = { id: string; provider: string; status: "ok" | "error" | "skipped"; counts: Record<string, number>; error?: string };

const clean = (m: string, n: number) => m.replace(/https?:\/\/\S+/g, "<url>").slice(0, n);

function add(into: Record<string, number>, from: Record<string, unknown>) {
  for (const [k, v] of Object.entries(from)) if (typeof v === "number") into[k] = (into[k] ?? 0) + v;
}

function mark(db: Db, userId: string, id: string, status: string, error: string | null, syncedAt: string | null) {
  db.prepare(
    "UPDATE linked_accounts SET status=CASE WHEN ?='error' AND status='reauth' THEN 'reauth' ELSE ? END, last_error=CASE WHEN ? IN ('error','reauth') AND status='reauth' THEN last_error ELSE ? END, last_sync_at=COALESCE(?, last_sync_at), updated_at=? WHERE id=? AND user_id=?",
  ).run(status, status, status, error, syncedAt, new Date().toISOString(), id, userId);
}

async function syncOne(db: Db, userId: string, a: Acct, now: Date): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (a.provider === "google") {
    add(counts, await syncCalendars(db, userId, a.id, { now }));
    try {
      add(counts, await syncGmail(db, userId, a.id, { now }));
    } catch (e) {
      const partial = (e as { counts?: Record<string, unknown> }).counts;
      const merged: Record<string, number> = { ...counts };
      if (partial) add(merged, partial);
      if (e !== null && typeof e === "object") (e as { counts?: unknown }).counts = merged;
      throw e;
    }
    return counts;
  }
  if (a.provider === "canvas" || a.provider === "ics") {
    let kind: unknown;
    try {
      kind = (JSON.parse(a.meta || "{}") as { kind?: unknown }).kind;
    } catch {
      kind = undefined;
    }
    const r =
      a.provider === "canvas"
        ? await syncCanvas(db, userId, a.id, { now })
        : kind === "academic"
          ? await syncAcademic(db, userId, a.id, { now })
          : await syncIcs(db, userId, a.id, { now });
    if (r.status === "error") throw new Error(r.error || "sync failed");
    add(counts, { added: r.added, updated: r.updated, removed: r.removed });
    return counts;
  }
  throw new Error(`unsupported provider ${a.provider}`);
}

export const runSync: RunSync = async (user, ctx) => {
  try {
    const { db, now } = ctx;
    const rows = db
      .prepare("SELECT id, provider, status, meta FROM linked_accounts WHERE user_id = ? ORDER BY id")
      .all(user.id) as Acct[];
    if (rows.length === 0) return { status: "skipped", summary: { reason: "no linked accounts", accounts: [] } };
    const accounts: Out[] = [];
    const errors: string[] = [];
    for (const a of rows) {
      if (a.status === "reauth") {
        accounts.push({ id: a.id, provider: a.provider, status: "skipped", counts: {} });
        continue;
      }
      try {
        const counts = await syncOne(db, user.id, a, now);
        mark(db, user.id, a.id, "active", null, now.toISOString());
        accounts.push({ id: a.id, provider: a.provider, status: "ok", counts });
      } catch (e) {
        const msg = clean(e instanceof Error ? e.message : String(e), 200);
        const reauth = e instanceof DecryptError || (e instanceof TokenFailureError && e.needsReauth);
        const counts: Record<string, number> = {};
        const partial = (e as { counts?: Record<string, unknown> }).counts;
        if (partial) add(counts, partial);
        try {
          mark(db, user.id, a.id, reauth ? "reauth" : "error", msg, null);
        } catch {
          /* keep going */
        }
        errors.push(`${a.provider}: ${msg}`);
        accounts.push({ id: a.id, provider: a.provider, status: "error", counts, error: msg });
      }
    }
    await pollDocumentsSafe(db, user.id, now).catch(() => {});
    if (errors.length) return { status: "error", summary: { error: clean(errors.join("; "), 500), accounts } };
    return { status: "ok", summary: { accounts } };
  } catch (e) {
    return { status: "error", summary: { error: clean(e instanceof Error ? e.message : "sync failed", 200) } };
  }
};
