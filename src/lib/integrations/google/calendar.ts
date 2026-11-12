import { TokenFailureError } from "@/lib/integrations/errors";
import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { fetchWithRetry, HttpError } from "../http";
import { removeEvent, removeMissing, upsertSyncedEvent } from "../store";
import { syncWindow } from "../ics-source";
import { getAccessToken } from "./tokens";

type CalendarSyncCounts = { calendars: number; inserted: number; updated: number; unchanged: number; removed: number };

function plannerIdOf(meta: string | null | undefined): string | undefined {
  try {
    return (JSON.parse(meta || "{}") as { plannerCalendarId?: string }).plannerCalendarId;
  } catch {
    return undefined;
  }
}

const API = "https://www.googleapis.com/calendar/v3";

type GCalendar = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string };
type GTime = { date?: string; dateTime?: string };
type GEvent = {
  id: string;
  status?: string;
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GTime;
  end?: GTime;
};
type Page<T> = { items?: T[]; nextPageToken?: string; nextSyncToken?: string };

type Auth = { token: string; refresh: () => Promise<void> };

/** GET a Google API path; on a 401 force one token refresh and retry once. */
async function getJson<T>(auth: Auth, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${API}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const go = () => fetchWithRetry(url, { headers: { authorization: `Bearer ${auth.token}` } });
  let res: Response;
  try {
    res = await go();
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 401)) throw e;
    await auth.refresh();
    res = await go();
  }
  return (await res.json()) as T;
}

/** All-day dates become midnight UTC (end exclusive, as Google sends them); timed values become ISO UTC. */
const iso = (t: GTime): string | null => {
  if (t.date) return `${t.date}T00:00:00.000Z`;
  if (t.dateTime) return new Date(t.dateTime).toISOString();
  return null;
};

export async function syncCalendars(
  db: Db,
  userId: string,
  accountId: string,
  opts: { now: Date },
): Promise<CalendarSyncCounts> {
  const counts: CalendarSyncCounts = { calendars: 0, inserted: 0, updated: 0, unchanged: 0, removed: 0 };
  const tok = await getAccessToken(db, userId, accountId);
  if (!tok.ok) throw new TokenFailureError(`google token unavailable: ${tok.reason}`, tok.reason);
  const auth: Auth = {
    token: tok.token,
    refresh: async () => {
      const r = await getAccessToken(db, userId, accountId, { force: true });
      if (!r.ok) throw new TokenFailureError(`google token unavailable: ${r.reason}`, r.reason);
      auth.token = r.token;
    },
  };

  const acct = db.prepare("SELECT meta FROM linked_accounts WHERE id=? AND user_id=?").get(accountId, userId) as { meta: string | null } | undefined;
  const plannerId = plannerIdOf(acct?.meta);

  // 1. calendarList -> calendars rows
  const list: GCalendar[] = [];
  let pageToken: string | undefined;
  do {
    const p = await getJson<Page<GCalendar>>(auth, "/users/me/calendarList", pageToken ? { pageToken } : {});
    list.push(...(p.items ?? []));
    pageToken = p.nextPageToken;
  } while (pageToken);

  const t = new Date().toISOString();
  const seen = new Set<string>();
  for (const c of list) {
    seen.add(c.id);
    const name = c.summaryOverride ?? c.summary ?? null;
    const color = c.backgroundColor ?? null;
    const row = db
      .prepare("SELECT name,color FROM calendars WHERE user_id=? AND linked_account_id=? AND external_id=?")
      .get(userId, accountId, c.id) as { name: string | null; color: string | null } | undefined;
    if (!row) {
      const included = c.id === plannerId || c.summary === "Planner" ? 0 : 1;
      db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,color,included,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(randomUUID(), userId, accountId, c.id, name, color, included, t, t);
    } else if (row.name !== name || row.color !== color) {
      db.prepare("UPDATE calendars SET name=?, color=?, updated_at=? WHERE user_id=? AND linked_account_id=? AND external_id=?")
        .run(name, color, t, userId, accountId, c.id);
    }
  }

  // calendars gone from the list: delete with their events
  const stored = db.prepare("SELECT external_id FROM calendars WHERE user_id=? AND linked_account_id=?").all(userId, accountId) as { external_id: string }[];
  for (const s of stored) {
    if (seen.has(s.external_id)) continue;
    counts.removed += removeMissing(db, userId, "google", `${accountId}:${s.external_id}:`, []);
    db.prepare("DELETE FROM calendars WHERE user_id=? AND linked_account_id=? AND external_id=?").run(userId, accountId, s.external_id);
  }

  // 2. events per calendar
  const cals = db
    .prepare("SELECT id,external_id,included,sync_token FROM calendars WHERE user_id=? AND linked_account_id=?")
    .all(userId, accountId) as { id: string; external_id: string; included: number; sync_token: string | null }[];
  const setToken = (id: string, v: string | null) =>
    db.prepare("UPDATE calendars SET sync_token=? WHERE id=? AND user_id=?").run(v, id, userId);

  for (const cal of cals) {
    const prefix = `${accountId}:${cal.external_id}:`;
    if (!cal.included) {
      counts.removed += removeMissing(db, userId, "google", prefix, []);
      if (cal.sync_token) setToken(cal.id, null);
      continue;
    }
    counts.calendars++;
    const path = `/calendars/${encodeURIComponent(cal.external_id)}/events`;

    const run = async (incremental: boolean) => {
      const keep: string[] = [];
      let next: string | undefined;
      let page: string | undefined;
      do {
        const params: Record<string, string> = { singleEvents: "true", maxResults: "250" };
        if (incremental) params.syncToken = cal.sync_token!;
        else {
          const w = syncWindow(opts.now);
          params.timeMin = w.from;
          params.timeMax = w.to;
        }
        if (page) params.pageToken = page;
        const p = await getJson<Page<GEvent>>(auth, path, params);
        for (const e of p.items ?? []) {
          const externalId = `${prefix}${e.id}`;
          if (e.status === "cancelled") {
            removeEvent(db, userId, "google", externalId);
            counts.removed++;
            continue;
          }
          const start = e.start && iso(e.start);
          const end = e.end && iso(e.end);
          if (!start || !end) continue;
          keep.push(externalId);
          counts[
            upsertSyncedEvent(db, userId, {
              source: "google",
              externalId,
              kind: "event",
              title: e.summary ?? null,
              start,
              end,
              allDay: !!e.start?.date,
              location: e.location ?? null,
              description: e.description ?? null,
              calendarId: cal.id,
              raw: JSON.stringify({ htmlLink: e.htmlLink ?? null }),
            })
          ]++;
        }
        page = p.nextPageToken;
        next = p.nextSyncToken ?? next;
      } while (page);
      if (!incremental) counts.removed += removeMissing(db, userId, "google", prefix, keep);
      setToken(cal.id, next ?? null);
    };

    if (cal.sync_token) {
      try {
        await run(true);
        continue;
      } catch (err) {
        if (!(err instanceof HttpError && err.status === 410)) continue; // retried next sync; other calendars proceed
        setToken(cal.id, null);
      }
    }
    try {
      await run(false);
    } catch { // non-410 per-calendar fetch errors are swallowed by design (accepted)
      // one failing calendar must not block the others; it is retried on the next sync
    }
  }
  return counts;
}
