import { runJudgment, type StageModel } from "@/lib/agent/extractor";
import type { Usage } from "@/lib/agent/cli";
import type { Db } from "@/lib/db";
import { clearStaleNotes, upsertNote } from "../notes";

type Option = { id: string; title: string; start: string; end: string };
type Event = { id: string; title: string | null; start: string; end: string; calendar_id: string | null; created_at: string };

const MAX_REASON = 200;
const MODEL_TIMEOUT_MS = 25000;
const MAX_MODEL_CALLS = 3;

/** Per-run model budget: after the first failure or timeout, or MAX_MODEL_CALLS calls, the rule decides for the rest of the run. */
export type Decision = { choice: string; reason: string };
export type ConflictRun = { calls: number; off: boolean; enabled?: boolean; model?: StageModel; onUsage?: (u: Usage) => void };
export const newConflictRun = (o: Pick<ConflictRun, "enabled" | "model" | "onUsage"> = {}): ConflictRun => ({ calls: 0, off: o.enabled === false, ...o });

/** One line, no control characters: safe to store in a note or decision. */
export const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();

/**
 * Ask the model to pick one option id. A stored decision for the same key is reused (no model call) while it is still
 * offered and `accept`s. Returns null when the model fails, picks something not offered or `accept` refuses: the caller's rule decides.
 * A new decision is saved at once, unless `defer` is given: then it is pushed there for the caller to save.
 */
export async function decide(
  db: Db, uid: string, now: Date, key: string, kind: "overlap" | "overflow", options: Option[], run: ConflictRun, accept: (id: string) => boolean,
  defer?: [string, Decision & { at: string }][],
): Promise<{ choice: string; reason: string } | null> {
  const ids = options.map((o) => o.id);
  const stored = db.prepare("SELECT choice, reason FROM conflict_decisions WHERE user_id=? AND key=?").get(uid, key) as Decision | undefined;
  if (stored && ids.includes(stored.choice) && accept(stored.choice)) return stored;
  if (run.off || run.calls >= MAX_MODEL_CALLS) return null;
  run.calls++;
  try {
    const schema = {
      type: "object",
      properties: { choice: { type: "string", enum: ids }, reason: { type: "string", maxLength: MAX_REASON } },
      required: ["choice", "reason"],
    };
    const r = await runJudgment("conflict-resolver", { kind, now: now.toISOString(), options }, schema, (v) => {
      const o = v as { choice?: unknown; reason?: unknown };
      if (typeof o?.choice !== "string" || !ids.includes(o.choice)) throw new Error("choice is not one of the offered options");
      return { choice: o.choice, reason: clean(String(o.reason ?? "")).slice(0, MAX_REASON) };
    }, MODEL_TIMEOUT_MS, run.model);
    if (r.usage) run.onUsage?.(r.usage);
    if (!r.ok) { run.off = true; return null; }
    if (!accept(r.data.choice)) return null;
    if (defer) defer.push([key, { ...r.data, at: now.toISOString() }]);
    else saveDecision(db, uid, key, r.data, now.toISOString());
    return r.data;
  } catch {
    run.off = true;
    return null;
  }
}

const saveDecision = (db: Db, uid: string, key: string, d: Decision, at: string) =>
  db.prepare(
    `INSERT INTO conflict_decisions(user_id,key,choice,reason,decided_at) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id,key) DO UPDATE SET choice=excluded.choice, reason=excluded.reason, decided_at=excluded.decided_at`,
  ).run(uid, key, d.choice, d.reason, at);

const ms = (s: string) => Date.parse(s);

/**
 * Overlapping fixed events: the loser of each pair is hidden for planning only (event rows are unchanged) and carries a conflict note.
 * Same title and time on two calendars: a rule keeps one copy, no model call. Other overlaps go to the model, then to a rule
 * (earlier-created, then longer, then id). Never throws: on any failure nothing is hidden.
 */
export async function hideConflictingEvents(db: Db, uid: string, now: Date, windowEnd: number, run: ConflictRun): Promise<Set<string>> {
  const hidden = new Set<string>();
  const notes: [string, string][] = [];
  const pending: [string, Decision & { at: string }][] = [];
  try {
    const events = db.prepare(
      `SELECT e.id, e.title, e."start", e."end", e.calendar_id, e.created_at FROM events e
       JOIN event_triage t ON t.user_id = e.user_id AND t.event_id = e.id AND t.class = 'essential'
       WHERE e.user_id = ? AND e.all_day = 0 AND e.kind != 'assignment' AND e."end" > ? AND e."start" < ? ORDER BY e."start", e.id`,
    ).all(uid, new Date(now.getTime() - 86400000).toISOString(), new Date(windowEnd).toISOString()) as Event[];
    const label = (e: Event) => `"${clean(e.title ?? "Event")}"`;
    const hide = (loser: Event, winner: Event, why: string) => {
      hidden.add(loser.id);
      notes.push([`event:${loser.id}`, `Hidden from planning: ${why}. Kept ${label(winner)}.`]);
    };
    for (let i = 0; i < events.length; i++) {
      for (let j = i + 1; j < events.length; j++) {
        const [a, b] = [events[i], events[j]];
        if (hidden.has(a.id) || hidden.has(b.id) || !(ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end))) continue;
        // Rule order: earlier-created, then longer, then id.
        const [first, second] = [a, b].sort((x, y) => x.created_at.localeCompare(y.created_at) || (ms(y.end) - ms(y.start)) - (ms(x.end) - ms(x.start)) || x.id.localeCompare(y.id));
        const duplicate = !!a.title?.trim() && a.title === b.title && ms(a.start) === ms(b.start) && ms(a.end) === ms(b.end) && a.calendar_id !== b.calendar_id;
        if (duplicate) {
          hide(second, first, `duplicate of ${label(first)} (same title and time on another calendar)`);
          continue;
        }
        const options = [a, b].map((e) => ({ id: `event:${e.id}`, title: clean(e.title ?? "Event"), start: e.start, end: e.end }));
        const key = `overlap:${options.map((o) => o.id).sort().join("|")}`;
        const pick = await decide(db, uid, now, key, "overlap", options, run, () => true, pending);
        const winner = pick ? (pick.choice === `event:${a.id}` ? a : b) : first;
        const loser = winner === a ? b : a;
        hide(loser, winner, `overlaps ${label(winner)} (${pick ? pick.reason : "the earlier-created event is kept"})`);
      }
    }
    // Written only once the whole loop succeeded, in one transaction: a failure leaves no notes or decisions behind.
    db.transaction(() => {
      for (const [ref, text] of notes) upsertNote(db, uid, ref, text, "conflict");
      for (const [key, d] of pending) saveDecision(db, uid, key, d, d.at);
      clearStaleNotes(db, uid, "conflict", new Set([...hidden].map((id) => `event:${id}`)));
    })();
  } catch {
    hidden.clear();
  }
  return hidden;
}
