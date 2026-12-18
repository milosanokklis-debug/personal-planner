import type { Proposal } from "@ops-hub/client";
import type { Db } from "@/lib/db";
import { openPlannerCalendar } from "@/lib/integrations/google/planner-calendar";
import { withHub, type HubResult } from "./hub";
import { opsOwnerId } from "./owner";

/**
 * Calendar proposals (contract v2: the hub stores and asks, the website applies). An approved "add" proposal with a
 * start and end becomes one event on the Planner calendar, marked with the private property opsProposalId so it is
 * made once (checked locally and on Google). Proposals approved elsewhere (a one-tap link) are applied by the
 * sweep. Move, delete, other, or an add without usable times: the hub records the approval and the site says to
 * apply it by hand; the planner never edits events on the owner's other calendars.
 */
export type ProposalView = {
  id: string; kind: string; title: string; state: string; created_at: string; created_by: string;
  start_at: string | null; end_at: string | null; location: string | null; mailbox: string | null; applicable: boolean;
};
export type Applied = "created" | "manual" | "none";

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
// Untrusted detail: only full ISO 8601 times with Z or an offset, from a day ago to two years ahead.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const iso = (v: unknown) => {
  const s = str(v);
  if (!s || !ISO.test(s)) return null;
  const t = Date.parse(s);
  const now = Date.now();
  return Number.isFinite(t) && t >= now - 86_400_000 && t <= now + 730 * 86_400_000 ? new Date(t).toISOString() : null;
};
const DAY = 86_400_000;

/** The times and place in a proposal's free-form detail (detail.start_at/end_at, or detail.event.*), when usable. */
export function viewOf(p: Proposal): ProposalView {
  const d = (p.detail ?? {}) as Record<string, unknown>;
  const ev = (d.event && typeof d.event === "object" ? d.event : {}) as Record<string, unknown>;
  const start = iso(d.start_at ?? d.start ?? ev.start_at ?? ev.start);
  const end = iso(d.end_at ?? d.end ?? ev.end_at ?? ev.end);
  const timed = !!start && !!end && Date.parse(start) < Date.parse(end) && Date.parse(end) - Date.parse(start) <= 14 * 86_400_000;
  return {
    id: p.id, kind: p.kind, title: p.title, state: p.state, created_at: p.created_at, created_by: p.created_by,
    start_at: timed ? start : null, end_at: timed ? end : null,
    location: str(d.location ?? ev.location)?.slice(0, 300) ?? null,
    mailbox: str(d.mailbox)?.slice(0, 300) ?? null,
    applicable: p.kind === "add" && timed,
  };
}

export async function loadPending(): Promise<HubResult<ProposalView[]>> {
  const r = await withHub((c) => c.listProposals({ state: "pending" }));
  return r.ok ? { ok: true, value: r.value.map(viewOf) } : r;
}

// One apply at a time in this process, so a click and the sweep never both pass the "not on Google yet" check.
let chain: Promise<unknown> = Promise.resolve();

/** Applies an approved proposal once. "created": the event is on the Planner calendar; "manual": the owner applies it. */
export function applyProposal(db: Db, userId: string, p: Proposal): Promise<Applied> {
  const run = chain.then(() => applyNow(db, userId, p));
  chain = run.catch(() => undefined);
  return run;
}

async function applyNow(db: Db, userId: string, p: Proposal): Promise<Applied> {
  const done = db.prepare("SELECT outcome FROM ops_applied_proposals WHERE user_id=? AND proposal_id=?").get(userId, p.id) as { outcome: Applied } | undefined;
  if (done) return done.outcome;
  const v = viewOf(p);
  const record = (outcome: Applied, eventId: string | null) =>
    db.prepare("INSERT OR IGNORE INTO ops_applied_proposals(user_id,proposal_id,outcome,event_id,start_at,end_at,title) VALUES(?,?,?,?,?,?,?)")
      .run(userId, p.id, outcome, eventId, outcome === "created" ? new Date(v.start_at!).toISOString() : null, outcome === "created" ? new Date(v.end_at!).toISOString() : null, p.title.slice(0, 300));
  if (!v.applicable) {
    record("manual", null);
    return "manual";
  }
  const target = await openPlannerCalendar(db, userId);
  if (target.kind !== "ok") throw new Error(target.kind === "none" ? "no Google account is linked to host the Planner calendar" : target.error);
  const path = `/calendars/${encodeURIComponent(target.calId)}/events`;
  const existing = await target.call<{ items?: { id: string }[] }>("find proposal event", "GET", path, undefined,
    new URLSearchParams({ privateExtendedProperty: `opsProposalId=${p.id}`, maxResults: "5" }));
  let eventId = existing.items?.[0]?.id ?? null;
  if (!eventId) {
    const ev = await target.call<{ id: string }>("create proposal event", "POST", path, {
      summary: p.title.slice(0, 300), // the title the owner approved
      ...(v.location ? { location: v.location } : {}),
      start: { dateTime: v.start_at },
      end: { dateTime: v.end_at },
      description: "Added from an approved calendar proposal (ops hub).",
      extendedProperties: { private: { opsProposalId: p.id } },
    });
    eventId = ev.id;
  }
  record("created", eventId);
  return "created";
}

export type DecideOutcome =
  | { status: "ok"; proposal: ProposalView; applied: Applied }
  | { status: "hub"; failure: Exclude<HubResult<never>, { ok: true }> }
  | { status: "apply_failed"; proposal: ProposalView; error: string };

export async function decide(db: Db, userId: string, id: string, decision: "approve" | "reject"): Promise<DecideOutcome> {
  const r = await withHub((c) => c.decideProposal(id, decision));
  if (!r.ok) return { status: "hub", failure: r };
  if (r.value.state !== "approved") return { status: "ok", proposal: viewOf(r.value), applied: "none" };
  try {
    return { status: "ok", proposal: viewOf(r.value), applied: await applyProposal(db, userId, r.value) };
  } catch (e) {
    // The hub already holds the approval; the sweep tries the calendar write again.
    return { status: "apply_failed", proposal: viewOf(r.value), error: e instanceof Error ? e.message : "unknown error" };
  }
}

/** Applies approved proposals not applied yet (approved here, or through a one-tap link). */
export async function sweepApprovedProposals(db: Db): Promise<void> {
  const userId = opsOwnerId(db);
  if (!userId) return;
  const r = await withHub((c) => c.listProposals({ state: "approved" }));
  if (!r.ok) return;
  // Only recent decisions: the first run must not replay every old approval onto the calendar.
  const since = Date.now() - 7 * DAY;
  for (const p of r.value.filter((x) => Date.parse(x.decided_at ?? x.created_at) >= since)) {
    try {
      await applyProposal(db, userId, p);
    } catch (e) {
      // One failing proposal must not block the others; it is tried again next minute.
      console.error(`ops proposals: apply ${p.id} failed: ${e instanceof Error ? e.message : e}`);
    }
  }
}
