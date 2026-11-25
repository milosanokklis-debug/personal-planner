import type { HubNotification, ProgressAnswer } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";

/**
 * The website is the owner's notification surface this round (no phone push): the hub's notifications (summaries,
 * progress prompts, warnings, proposals, check-ins) from the last 7 days, newest first. The one-tap link urls are
 * bearer approvals, so they never reach the browser; answers go through the planner's own routes instead
 * (progress: POST /v1/tasks/:id/progress; proposals: the approvals route). A proposal's id is read from the link's
 * payload (base64url JSON {n, a, p?, t?, e}); the signature is not needed for that and is not checked here.
 */
import type { InboxNote } from "./inbox-shape";

export * from "./inbox-shape";
export const ANSWERS: ProgressAnswer[] = ["done", "partly", "not_started"];
const DAYS = 7;
const HUB_PAGE = 200; // the hub returns at most this many notifications a call
const MAX_PAGES = 10;

function linkPayload(url: string): Record<string, unknown> | null {
  try {
    const seg = new URL(url).pathname.split("/").pop() ?? "";
    const p = JSON.parse(Buffer.from(seg.split(".")[0], "base64url").toString("utf8"));
    return p && typeof p === "object" ? p : null;
  } catch {
    return null;
  }
}

export function noteView(n: HubNotification): InboxNote {
  const proposal = n.actions.map((a) => linkPayload(a.url)?.p).find((p): p is string => typeof p === "string") ?? null;
  return {
    id: n.id, kind: n.kind, title: n.title, body: n.body, state: n.state, created_at: n.created_at,
    items: (n.items ?? []).map((i) => ({ task_id: i.task_id, title: i.title })),
    actions: n.actions.map((a) => a.label),
    proposal_id: n.kind === "proposal" ? proposal : null,
  };
}

export async function loadInbox(now = new Date()): Promise<HubResult<InboxNote[]>> {
  const from = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  // The hub returns at most 200, oldest first: page forward so the newest are not cut off.
  const r = await withHub(async (c) => {
    const all = new Map<string, HubNotification>();
    let since = from;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await c.listNotifications({ since });
      for (const n of page) all.set(n.id, n);
      const last = page.at(-1)?.created_at;
      if (page.length < HUB_PAGE || !last) break;
      // since is exclusive: step back 1 ms so notes sharing the last timestamp are not skipped (the Map drops repeats)
      const next = new Date(Date.parse(last) - 1).toISOString();
      if (next <= since) break;
      since = next;
    }
    return [...all.values()];
  });
  if (!r.ok) return r;
  return { ok: true, value: r.value.map(noteView).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id)) };
}

export function validateProgress(b: Record<string, unknown>):
  | { ok: true; taskId: string; input: { answer: ProgressAnswer; minutes_left?: number } }
  | { ok: false; error: string } {
  const taskId = typeof b.task_id === "string" && b.task_id && b.task_id.length <= 200 ? b.task_id : null;
  if (!taskId) return { ok: false, error: "task_id is required" };
  if (!ANSWERS.includes(b.answer as ProgressAnswer)) return { ok: false, error: "answer must be done, partly or not_started" };
  const answer = b.answer as ProgressAnswer;
  if (b.minutes_left === undefined || b.minutes_left === null) return { ok: true, taskId, input: { answer } };
  if (answer !== "partly") return { ok: false, error: "minutes_left only goes with partly" };
  const m = b.minutes_left;
  if (typeof m !== "number" || !Number.isInteger(m) || m < 0 || m > 10000) return { ok: false, error: "minutes_left must be a whole number from 0 to 10000" };
  return { ok: true, taskId, input: { answer, minutes_left: m } };
}
