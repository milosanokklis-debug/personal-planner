import type { Device, HubEvent } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import type { ActivityItem, ActivityPage } from "./activity-shape";

const PAGE = 100;
const FIRST_PAGE_DAYS = 7;
const MAX_HUB_PAGES = 5; // the hub returns at most 1000 events a call, oldest first
const TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const DETAIL_KEYS = ["title", "answer", "reason", "decision", "state"] as const;

export type ActivityQuery = { before: number | null; type: string | null };

export function validateActivityQuery(p: URLSearchParams): { ok: true; value: ActivityQuery } | { ok: false; error: string } {
  const b = p.get("before");
  const t = p.get("type");
  if (b !== null && (!/^\d+$/.test(b) || Number(b) < 1)) return { ok: false, error: "before must be an event id" };
  if (t !== null && (t.length > 64 || !TYPE.test(t))) return { ok: false, error: "type must be an event type like task.progress" };
  return { ok: true, value: { before: b === null ? null : Number(b), type: t } };
}

const oneLine = (v: unknown) => String(v).replace(/\s+/g, " ").trim().slice(0, 80);

/** A fixed one-line text from the type, subject and one detail field: "Task t1 progress · partly". */
export function describeEvent(e: HubEvent): string {
  const [noun, ...rest] = e.type.split(".");
  const verb = rest.join(" ").replaceAll("_", " ");
  const head = rest.length ? `${noun[0].toUpperCase()}${noun.slice(1)} ${oneLine(e.subject_id)} ${verb}` : `${e.type} ${oneLine(e.subject_id)}`;
  const key = DETAIL_KEYS.find((k) => typeof e.data?.[k] === "string" && e.data[k]);
  const text = key ? `${head} · ${oneLine(e.data[key])}` : head;
  return KNOWN.has(e.type) ? text : `${text} (${e.type})`;
}
// Types the text reads well for; other types also show the raw type so nothing is hidden.
const KNOWN = new Set(["task.created", "task.updated", "task.progress", "job.created", "job.claimed", "job.completed", "job.failed",
  "proposal.created", "proposal.decided", "replan.requested", "replan.sent", "replan.failed", "settings.updated", "notification.sent"]);

export function actorLabel(actor: string, devices: Map<string, string>): string {
  const [kind, ...rest] = actor.split(":");
  const id = rest.join(":");
  if (kind === "device" && id) return devices.get(id) ?? `device ${id}`;
  if ((kind === "person" || kind === "service") && id) return id;
  return actor;
}

/** Newest first, at most 100. No `before`: the last 7 days' newest. `before`: ids in (before-101, before). */
export async function loadActivity(q: ActivityQuery): Promise<HubResult<ActivityPage>> {
  const [r, d] = await Promise.all([
    withHub(async (c) => {
      const type = q.type ?? undefined;
      if (q.before !== null) {
        const since = Math.max(0, q.before - PAGE - 1);
        const rows = (await c.listEvents({ since: String(since), type })).filter((e) => e.id < q.before! && (!type || e.type === type));
        return { rows, since };
      }
      let since = new Date(Date.now() - FIRST_PAGE_DAYS * 86_400_000).toISOString();
      const rows: HubEvent[] = [];
      for (let i = 0; i < MAX_HUB_PAGES; i++) {
        const page = await c.listEvents({ since, type });
        rows.push(...page.filter((e) => !type || e.type === type));
        if (page.length < 1000) break;
        since = String(page.at(-1)!.id);
      }
      return { rows, since: null as number | null };
    }),
    withHub((c) => c.listDevices()),
  ]);
  if (!r.ok) return r;
  const devices = new Map((d.ok ? d.value : ([] as Device[])).map((x) => [x.id, x.name]));
  const newest = [...new Map(r.value.rows.map((e) => [e.id, e])).values()].sort((a, b) => b.id - a.id).slice(0, PAGE);
  const events: ActivityItem[] = newest.map((e) => ({ id: e.id, at: e.at, type: e.type, text: describeEvent(e), actor: e.actor, actor_label: actorLabel(e.actor, devices) }));
  // A before page covers exactly (since, before), so the next older page starts at since+1 even when the type filter left it short.
  const older = r.value.since !== null ? (r.value.since > 0 ? r.value.since + 1 : null) : (events.length && events.at(-1)!.id > 1 ? events.at(-1)!.id : null);
  return { ok: true, value: { events, older } };
}
