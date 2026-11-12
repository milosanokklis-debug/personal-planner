import { encrypt } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import { fetchUserUrl, fetchWithRetry, HttpError, type LookupFn } from "@/lib/integrations/http";
import { parseIcs } from "@/lib/integrations/ics";
import {
  applyEvents, hostOf, insertAccount, loadAccount, metaUrl, runAccountSync, syncWindow, validatePublicUrl,
  type SyncOpts, type SyncResult,
} from "@/lib/integrations/ics-source";
import type { SyncedEvent } from "@/lib/integrations/store";

const MAX_PAGES = 20;
const MAX_BYTES = 5 * 1024 * 1024;

export async function addCanvasAccount(
  db: Db,
  userId: string,
  input: { feedUrl?: string; baseUrl?: string; token?: string; lookup?: LookupFn },
): Promise<{ id: string }> {
  const feed = input.feedUrl?.trim();
  const base = input.baseUrl?.trim();
  const token = input.token?.trim();
  if (!feed && !(base && token)) throw new Error("Provide a feed URL or a base URL with a token");
  if (!!base !== !!token) throw new Error("Base URL and token go together");
  const meta: Record<string, unknown> = {};
  if (feed) {
    const u = await validatePublicUrl(feed, input.lookup);
    meta.urlEnc = encrypt(u);
    meta.host = hostOf(u);
  }
  if (base) {
    const b = new URL(await validatePublicUrl(base, input.lookup));
    meta.baseUrlEnc = encrypt(b.origin);
    meta.host = b.host;
  }
  return { id: insertAccount(db, userId, "canvas", meta, token ? encrypt(token) : null) };
}

const ASSIGN_URL = /\/assignments\/(\d+)/;

function fromFeed(id: string, text: string, win: { from: string; to: string }): SyncedEvent[] {
  return parseIcs(text, win).map((e): SyncedEvent => {
    const uidA = e.uid.match(/^event-assignment-(\d+)$/);
    const uidE = e.uid.match(/^event-calendar-event-(\d+)$/);
    const urlA = e.url?.match(ASSIGN_URL);
    const aid = uidA?.[1] ?? urlA?.[1];
    const common = {
      source: "canvas",
      title: e.title,
      location: e.location,
      description: e.description,
      raw: JSON.stringify({ html_url: e.url ?? undefined }),
    };
    if (aid) return { ...common, externalId: `${id}:assignment:${aid}`, kind: "assignment", start: e.start, end: e.start };
    return {
      ...common,
      externalId: uidE ? `${id}:event:${uidE[1]}` : `${id}:${e.externalId}`,
      kind: "event",
      start: e.start,
      end: e.end,
      allDay: e.allDay,
    };
  });
}

type Json = Record<string, unknown>;

async function getAll(url: URL, token: string, host: string, lookup?: LookupFn): Promise<Json[]> {
  const out: Json[] = [];
  let next: URL | null = url;
  for (let i = 0; next && i < MAX_PAGES; i++) {
    next.searchParams.set("per_page", "100");
    await validatePublicUrl(next.toString(), lookup);
    const res: Response = await fetchWithRetry(next, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 300 && res.status < 400) throw new HttpError(res.status);
    if (!res.ok) throw new HttpError(res.status);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("Response too large");
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new Error("Response too large");
    const data = JSON.parse(body) as unknown;
    if (Array.isArray(data)) out.push(...(data as Json[]));
    next = null;
    const m = res.headers.get("Link")?.match(/<([^>]+)>\s*;\s*rel="?next"?/);
    if (m) {
      try {
        const n = new URL(m[1], url);
        if (n.host === host && n.protocol === "https:") next = n;
      } catch {
        // ignore bad link
      }
    }
  }
  return out;
}

const iso = (v: unknown) => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

async function fromRest(
  id: string,
  baseUrl: string,
  token: string,
  win: { from: string; to: string },
  lookup?: LookupFn,
): Promise<SyncedEvent[]> {
  const base = new URL(baseUrl);
  const api = (p: string, q: Record<string, string> = {}) => {
    const u = new URL(`/api/v1${p}`, base);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u;
  };
  const inWin = (s: string) => s >= win.from && s <= win.to;
  const abs = (u: unknown) => (typeof u === "string" ? new URL(u, base).toString() : undefined);
  const out = new Map<string, SyncedEvent>();
  const assignment = (key: string, title: unknown, due: unknown, url: unknown, desc?: unknown) => {
    const d = iso(due);
    if (!d || !inWin(d)) return;
    out.set(`${id}:${key}`, {
      source: "canvas",
      externalId: `${id}:${key}`,
      kind: "assignment",
      title: String(title ?? "Assignment"),
      start: d,
      end: d,
      description: typeof desc === "string" ? desc : null,
      raw: JSON.stringify({ html_url: abs(url) }),
    });
  };
  const get = (u: URL) => getAll(u, token, base.host, lookup);

  const courses = await get(api("/courses", { enrollment_state: "active" }));
  const planner = await get(
    api("/planner/items", { start_date: win.from.slice(0, 10), end_date: win.to.slice(0, 10) }),
  );
  for (const p of planner) {
    const pl = (p.plannable ?? {}) as Json;
    if (pl.id == null || !pl.due_at) continue;
    const t = String(p.plannable_type);
    if (t === "assignment") assignment(`assignment:${String(pl.id)}`, pl.title, pl.due_at, p.html_url);
    else if (t === "quiz" || t === "discussion_topic")
      assignment(`${t}:${String(pl.id)}`, pl.title, pl.due_at, p.html_url);
    // calendar_event items are covered by the calendar_events endpoint (key event:ID)
  }
  const codes: string[] = [];
  for (const c of courses) {
    if (c.id == null) continue;
    codes.push(`course_${String(c.id)}`);
    // bucket=future: only upcoming work is wanted; past due items are not synced
    for (const a of await get(api(`/courses/${String(c.id)}/assignments`, { bucket: "future" })))
      assignment(`assignment:${String(a.id)}`, a.name, a.due_at, a.html_url, a.description);
  }
  const evUrl = api("/calendar_events", {
    type: "event",
    start_date: win.from.slice(0, 10),
    end_date: win.to.slice(0, 10),
  });
  for (const c of codes) evUrl.searchParams.append("context_codes[]", c);
  for (const e of await get(evUrl)) {
    const s = iso(e.start_at);
    if (!s || !inWin(s)) continue;
    const key = `${id}:event:${String(e.id)}`;
    out.set(key, {
      source: "canvas",
      externalId: key,
      kind: "event",
      title: String(e.title ?? "Event"),
      start: s,
      end: iso(e.end_at) ?? s,
      allDay: e.all_day === true,
      location: typeof e.location_name === "string" ? e.location_name : null,
      description: typeof e.description === "string" ? e.description : null,
      raw: JSON.stringify({ html_url: abs(e.html_url) }),
    });
  }
  return [...out.values()];
}

export async function syncCanvas(db: Db, userId: string, id: string, opts: SyncOpts = {}): Promise<SyncResult> {
  const acct = loadAccount(db, userId, id, "canvas");
  if (!acct) return { status: "error", added: 0, updated: 0, removed: 0, error: "Account not found" };
  const feedUrl = metaUrl(acct.meta);
  const baseUrl = metaUrl(acct.meta, "baseUrlEnc");
  return runAccountSync(
    db,
    userId,
    id,
    async () => {
      const win = syncWindow(opts.now ?? new Date());
      const items = new Map<string, SyncedEvent>();
      if (feedUrl) {
        const text = await fetchUserUrl(feedUrl, { lookup: opts.lookup });
        for (const e of fromFeed(id, text, win)) items.set(e.externalId, e);
      }
      if (baseUrl) {
        if (!acct.token) throw new Error("Missing token");
        await validatePublicUrl(baseUrl, opts.lookup);
        for (const e of await fromRest(id, baseUrl, acct.token, win, opts.lookup)) items.set(e.externalId, e);
      }
      return applyEvents(db, userId, "canvas", id, [...items.values()]);
    },
    () => [feedUrl ?? "", baseUrl ?? "", acct.token ?? ""],
  );
}
