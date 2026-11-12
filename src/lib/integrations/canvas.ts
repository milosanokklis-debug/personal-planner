import { encrypt } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import { assertPublicUrl, fetchJsonPages, fetchUserUrl, type LookupFn } from "@/lib/integrations/http";
import { parseIcs } from "@/lib/integrations/ics";
import {
  applyEvents, hostOf, insertAccount, loadAccount, metaUrl, runAccountSync, syncWindow,
  type SyncOpts, type SyncResult,
} from "@/lib/integrations/ics-source";
import type { SyncedEvent } from "@/lib/integrations/store";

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
    const u = (await assertPublicUrl(feed, input.lookup)).toString();
    meta.urlEnc = encrypt(u);
    meta.host = hostOf(u);
  }
  if (base) {
    const b = await assertPublicUrl(base, input.lookup);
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
    if (aid) return { ...common, externalId: `${id}:assignment:${aid}`, kind: "assignment", start: e.start, end: plus15(e.start) };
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

const plus15 = (s: string) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? s : new Date(t + 15 * 60_000).toISOString();
};

type Json = Record<string, unknown>;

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
      end: plus15(d),
      description: typeof desc === "string" ? desc : null,
      raw: JSON.stringify({ html_url: abs(url) }),
    });
  };
  const get = async (u: URL): Promise<Json[]> => {
    u.searchParams.set("per_page", "100");
    return (await fetchJsonPages(u.toString(), { token, lookup })) as Json[];
  };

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
    // no bucket filter: past-due items inside the sync window must stay; assignment() drops those outside it
    for (const a of await get(api(`/courses/${String(c.id)}/assignments`)))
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
  const known: string[] = []; // plaintexts for redaction; decrypted once, never in the catch
  return runAccountSync(
    db,
    userId,
    id,
    async () => {
      const acct = loadAccount(db, userId, id, "canvas");
      if (!acct) throw new Error("Account not found");
      const { token } = acct;
      if (token) known.push(token);
      const feedUrl = metaUrl(acct.meta);
      if (feedUrl) known.push(feedUrl);
      const baseUrl = metaUrl(acct.meta, "baseUrlEnc");
      if (baseUrl) known.push(baseUrl);
      const win = syncWindow(opts.now ?? new Date());
      const items = new Map<string, SyncedEvent>();
      if (feedUrl) {
        const text = await fetchUserUrl(feedUrl, { lookup: opts.lookup });
        for (const e of fromFeed(id, text, win)) items.set(e.externalId, e);
      }
      if (baseUrl) {
        if (!token) throw new Error("Missing token");
        for (const e of await fromRest(id, baseUrl, token, win, opts.lookup)) items.set(e.externalId, e);
      }
      return applyEvents(db, userId, "canvas", id, [...items.values()]);
    },
    () => known,
  );
}
