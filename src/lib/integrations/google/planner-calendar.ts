import { getDb, type Db } from "@/lib/db";
import { HttpError } from "../http";
import { googleFetch } from "./client";
import { getAccessToken } from "./tokens";

export type PlannedSessionInput = {
  id: string;
  title: string;
  start: string;
  end: string;
};
type Row = PlannedSessionInput & { status: string; external_event_id: string | null };
export type WriteResult = {
  status: "ok" | "skipped" | "error";
  created: number;
  updated: number;
  deleted: number;
  errors: string[];
  error?: string;
};

// The single push rule (assistant rows and anything the user touched go to Google). Use it as SQL via PUSH_SQL.
export const PUSH_SQL = `(source != 'wizard' AND (category IS NULL OR category IN ('task','project') OR source = 'user'))`;

const API = "https://www.googleapis.com/calendar/v3";
type GEvent = {
  id: string;
  summary?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  extendedProperties?: { private?: { plannerSessionId?: string } };
};

export function plannerHostAccountId(db: Db, userId: string): string | null {
  const s = db.prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(userId) as { prefs: string } | undefined;
  let stored: unknown;
  try {
    const p = JSON.parse(s?.prefs || "{}");
    const sync = p && typeof p === "object" ? (p as Record<string, unknown>).sync : undefined;
    stored = sync && typeof sync === "object" ? (sync as Record<string, unknown>).plannerAccountId : undefined;
  } catch {
    stored = undefined;
  }
  const rows = db
    .prepare("SELECT id,status FROM linked_accounts WHERE user_id=? AND provider='google' ORDER BY created_at, id")
    .all(userId) as { id: string; status: string }[];
  return rows.filter((r) => r.status !== "reauth").find((r) => r.id === stored)?.id ?? rows.find((r) => r.status === "active")?.id ?? null;
}

export type GoogleCall = <T>(label: string, method: string, path: string, body?: unknown, params?: URLSearchParams) => Promise<T>;
export type PlannerCalendar =
  | { kind: "none" }
  | { kind: "error"; error: string }
  | { kind: "ok"; accountId: string; calId: string; call: GoogleCall };

/**
 * The planner host account, an authorized Calendar API call helper, and the id of its "Planner" calendar (found by
 * name in calendarList and cached in the account's meta.plannerCalendarId). "none" when no host account is linked.
 * Throws the clear "cannot be created with the granted scopes" error when the calendar is missing.
 */
export async function openPlannerCalendar(db: Db, userId: string): Promise<PlannerCalendar> {
  const hostId = plannerHostAccountId(db, userId);
  const acct = hostId
    ? (db.prepare("SELECT id,meta FROM linked_accounts WHERE id=? AND user_id=?").get(hostId, userId) as
        | { id: string; meta: string | null }
        | undefined)
    : undefined;
  if (!acct) return { kind: "none" };

  const tok = await getAccessToken(db, userId, acct.id);
  if (!tok.ok) return { kind: "error", error: `google token unavailable: ${tok.reason}` };

  const call: GoogleCall = async <T>(label: string, method: string, path: string, body?: unknown, params?: URLSearchParams): Promise<T> => {
    const url = new URL(`${API}${path}`);
    params?.forEach((v, k) => url.searchParams.append(k, v));
    const res = await googleFetch(db, userId, acct.id, url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch((e) => {
      // message carries label and status only, never HttpError.body
      throw e instanceof HttpError ? new HttpError(e.status, `${label} failed: HTTP ${e.status}`) : e;
    });
    return (res.status === 204 ? {} : await res.json().catch(() => ({}))) as T;
  };

  // find or create the Planner calendar
  const meta = JSON.parse(acct.meta || "{}") as Record<string, unknown>;
  let calId = typeof meta.plannerCalendarId === "string" ? meta.plannerCalendarId : "";
  if (!calId) {
    let lp: string | undefined;
    do {
      const params = new URLSearchParams();
      if (lp) params.set("pageToken", lp);
      const list = await call<{ items?: { id: string; summary?: string }[]; nextPageToken?: string }>("list calendars", "GET", "/users/me/calendarList", undefined, params);
      calId = list.items?.find((c) => c.summary === "Planner")?.id ?? "";
      lp = calId ? undefined : list.nextPageToken;
    } while (lp);
    if (!calId) {
      try {
        calId = (await call<{ id: string }>("create calendar", "POST", "/calendars", { summary: "Planner" })).id;
      } catch (e) {
        if (e instanceof HttpError && e.status === 403)
          throw new Error('Planner calendar not found and cannot be created with the granted scopes: create a calendar named "Planner" in Google Calendar on the planner host account');
        throw e;
      }
    }
    meta.plannerCalendarId = calId;
    db.prepare("UPDATE linked_accounts SET meta=?, updated_at=? WHERE id=? AND user_id=?")
      .run(JSON.stringify(meta), new Date().toISOString(), acct.id, userId);
  }
  return { kind: "ok", accountId: acct.id, calId, call };
}

export async function writePlannedSessions(
  user: { id: string },
  input: PlannedSessionInput[],
  ctx?: { db?: Db; sweep?: { from: string; to: string } },
): Promise<WriteResult> {
  const out: WriteResult = { status: "ok", created: 0, updated: 0, deleted: 0, errors: [] };
  try {
    const db = ctx?.db ?? getDb();
    const sessions: Row[] = [];
    for (const s of input) {
      const r = db.prepare("SELECT status, external_event_id FROM planned_sessions WHERE id=? AND user_id=?").get(s.id, user.id) as
        | { status: string; external_event_id: string | null }
        | undefined;
      if (r) sessions.push({ ...s, status: r.status, external_event_id: r.external_event_id });
    }
    const target = await openPlannerCalendar(db, user.id);
    if (target.kind === "none") return { ...out, status: "skipped" };
    if (target.kind === "error") return { ...out, status: "error", error: target.error, errors: [target.error] };
    const { calId, call } = target;
    const del = async (cal: string, eventId: string) => {
      try {
        await call("delete event", "DELETE", `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(eventId)}`);
      } catch (e) {
        if (!(e instanceof HttpError && (e.status === 404 || e.status === 410))) throw e;
      }
    };

    const evPath = `/calendars/${encodeURIComponent(calId)}/events`;
    const setExt = (id: string, ext: string | null) =>
      db.prepare("UPDATE planned_sessions SET external_event_id=? WHERE id=? AND user_id=?").run(ext, id, user.id);
    const body = (s: PlannedSessionInput) => ({
      summary: s.title,
      start: { dateTime: s.start },
      end: { dateTime: s.end },
      extendedProperties: { private: { plannerSessionId: s.id } },
    });

    // existing Planner events in the sessions' span
    const gone = new Set<string>();
    const existing: GEvent[] = [];
    const sw = ctx?.sweep;
    if (sessions.length || sw) {
      const starts = sessions.map((s) => Date.parse(s.start));
      const ends = sessions.map((s) => Date.parse(s.end));
      if (sw) {
        starts.push(Date.parse(sw.from));
        ends.push(Date.parse(sw.to));
      }
      const params = new URLSearchParams({
        timeMin: new Date(Math.min(...starts)).toISOString(),
        timeMax: new Date(Math.max(...ends)).toISOString(),
        singleEvents: "true",
        maxResults: "2500",
      });
      // Planner is a dedicated calendar: list everything in the span (paged), filter orphans client-side
      let page: string | undefined;
      do {
        if (page) params.set("pageToken", page);
        const r = await call<{ items?: GEvent[]; nextPageToken?: string }>("list events", "GET", evPath, undefined, params);
        existing.push(...(r.items ?? []));
        page = r.nextPageToken;
      } while (page);
    }
    const byId = new Map(existing.map((e) => [e.id, e]));
    const same = (e: GEvent, s: PlannedSessionInput) =>
      e.summary === s.title &&
      Date.parse(e.start?.dateTime ?? "") === Date.parse(s.start) &&
      Date.parse(e.end?.dateTime ?? "") === Date.parse(s.end);

    for (const s of sessions) {
      if (s.status === "skipped") {
        if (s.external_event_id) {
          await del(calId, s.external_event_id);
          gone.add(s.external_event_id);
          out.deleted++;
        }
        setExt(s.id, null);
        continue;
      }
      const ext = s.external_event_id;
      if (ext) {
        const e = byId.get(ext);
        if (e && same(e, s)) continue;
        try {
          await call("update event", "PATCH", `${evPath}/${encodeURIComponent(ext)}`, body(s));
        } catch (err) {
          if (!(err instanceof HttpError && (err.status === 404 || err.status === 410))) throw err;
          const re = await call<{ id: string }>("create event", "POST", evPath, body(s));
          setExt(s.id, re.id);
        }
        out.updated++;
        continue;
      }
      const created = await call<{ id: string }>("create event", "POST", evPath, body(s));
      setExt(s.id, created.id);
      out.created++;
    }

    // skipped sessions (any, not only those passed in) still holding a calendar event
    const stale = db
      .prepare("SELECT id, external_event_id FROM planned_sessions WHERE user_id=? AND status='skipped' AND external_event_id IS NOT NULL")
      .all(user.id) as { id: string; external_event_id: string }[];
    for (const r of stale) {
      if (!gone.has(r.external_event_id)) {
        await del(calId, r.external_event_id);
        gone.add(r.external_event_id);
        out.deleted++;
      }
      setExt(r.id, null);
    }

    // orphans: Planner events whose session no longer exists for this user
    const known = new Map((db.prepare("SELECT id,status FROM planned_sessions WHERE user_id=?").all(user.id) as { id: string; status: string }[]).map((r) => [r.id, r.status]));
    for (const e of existing) {
      const sid = e.extendedProperties?.private?.plannerSessionId;
      if (!sid || gone.has(e.id)) continue;
      const st = known.get(sid);
      if (st !== undefined && st !== "skipped") continue;
      await del(calId, e.id);
      gone.add(e.id);
      if (st !== undefined) setExt(sid, null);
      out.deleted++;
    }
    return out;
  } catch (e) {
    const m = e instanceof Error ? e.message : "unknown error";
    return { ...out, status: "error", error: m, errors: [m] };
  }
}
