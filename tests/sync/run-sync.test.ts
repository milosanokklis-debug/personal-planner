import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { addAcademicSource } from "@/lib/integrations/academic";
import { addCanvasAccount } from "@/lib/integrations/canvas";
import { addIcsAccount } from "@/lib/integrations/ics-source";
import * as integrations from "@/lib/integrations";
import { runSync } from "@/lib/integrations";
import type { PlannedSessionInput, WriteResult } from "@/lib/integrations";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, string>;
const FX = join(__dirname, "fixtures");
const fx = (p: string) => readFileSync(join(FX, p), "utf8");
const NOW = new Date("2026-03-10T12:00:00.000Z");
const U = "u-1";
const U2 = "u-2";
const PRIMARY = "ada@example.com";
const CANVAS_URL = "https://93.184.216.34/feeds/calendars/user_demo_feed.ics";
const ICS_URL = "https://93.184.216.35/private/demo/basic.ics";
const ACAD_URL = "https://93.184.216.36/cal/calendar.ics";
const ICS_BODY =
  "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:Alpha\r\nDTSTART:20260910T150000Z\r\nDTEND:20260910T160000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

let db: Db;
let ics: { status: number; body: string };
let refreshReply: { status: number; body: unknown };
const ctx = () => ({ runId: "r1", trigger: "manual" as const, now: NOW, db });
const run = (u = U) => runSync({ id: u, email: `${u}@example.com` }, ctx());

function stub() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(raw);
    const json = (b: unknown, status = 200) =>
      new Response(typeof b === "string" ? b : JSON.stringify(b), { status, headers: { "content-type": "application/json", "retry-after": "0" } });
    if (u.host === "oauth2.googleapis.com") return json(refreshReply.body, refreshReply.status);
    if (u.host === "93.184.216.34") return new Response(fx("canvas/feed.ics"), { status: 200 });
    if (u.host === "93.184.216.35") return new Response(ics.body, { status: ics.status, headers: { "retry-after": "0" } });
    if (u.host === "93.184.216.36") return new Response(fx("academic/calendar.ics"), { status: 200 });
    if (u.host === "www.googleapis.com") {
      if (u.pathname === "/calendar/v3/users/me/calendarList")
        return json(fx(u.searchParams.get("pageToken") === "clpage2" ? "google/calendar/calendarList-page2.json" : "google/calendar/calendarList-page1.json"));
      const cal = /\/calendars\/([^/]+)\/events$/.exec(u.pathname)?.[1];
      if (cal) {
        if (u.searchParams.get("syncToken")) return json({ items: [], nextSyncToken: "SYNC-1" });
        if (decodeURIComponent(cal) === PRIMARY)
          return json(fx(u.searchParams.get("pageToken") === "evpage2" ? "google/calendar/events-primary-page2.json" : "google/calendar/events-primary-page1.json"));
        return json({ items: [], nextSyncToken: "SYNC-1" });
      }
    }
    if (u.host === "gmail.googleapis.com") {
      if (u.pathname.endsWith("/history")) return json(fx("google/gmail/history-empty.json"));
      if (u.pathname.endsWith("/messages")) return json(fx(u.searchParams.get("pageToken") ? "google/gmail/list-page2.json" : "google/gmail/list-page1.json"));
      if (u.pathname.endsWith("/profile")) return json(fx("google/gmail/profile.json"));
      const m = u.pathname.match(/\/messages\/([^/]+)$/);
      if (m) return json(fx(`google/gmail/message-${m[1]}.json`));
    }
    return json({}, 404);
  });
}

function addGoogle(user: string, id: string, email: string) {
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at) VALUES(?,?,'google',?,?,?,?,?)",
  ).run(id, user, `sub-${id}`, email, encrypt("tok-at-SECRET"), encrypt("tok-rt-SECRET"), "2099-01-01T00:00:00.000Z");
}
const seedUser = (id: string) =>
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(id, `g-${id}`, `${id}@example.com`, "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Row[];
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;
const snapshot = (u = U) => ({
  events: all("SELECT external_id,updated_at FROM events WHERE user_id=? ORDER BY source,external_id", u),
  mail: all("SELECT message_id,updated_at FROM email_items WHERE user_id=? ORDER BY linked_account_id,message_id", u),
  periods: all("SELECT external_id,updated_at FROM academic_periods WHERE user_id=? ORDER BY external_id", u),
});

async function setupAll() {
  addGoogle(U, "g1", PRIMARY);
  addGoogle(U, "g2", "bob@example.com");
  const c = await addCanvasAccount(db, U, { feedUrl: CANVAS_URL });
  const i = await addIcsAccount(db, U, { url: ICS_URL, label: "Club" });
  const a = await addAcademicSource(db, U, { url: ACAD_URL });
  return { g1: "g1", g2: "g2", canvas: c.id, ics: i.id, acad: a.id };
}

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  seedUser(U);
  seedUser(U2);
  ics = { status: 200, body: ICS_BODY };
  refreshReply = { status: 200, body: { access_token: "new", expires_in: 3600 } };
  stub();
});
afterEach(() => vi.unstubAllGlobals());

describe("runSync", () => {
  it("AC-8.1 syncs every linked account of the user, populates data for that user only, result ok with per-account counts", async () => {
    const ids = await setupAll();
    const other = await addIcsAccount(db, U2, { url: "https://93.184.216.37/x.ics", label: "Other" });
    const res = await run();
    expect(res.status).toBe("ok");
    const accounts = (res.summary as { accounts: { id: string; provider: string; status: string; counts: unknown }[] }).accounts;
    expect(accounts.map((a) => a.id).sort()).toEqual(Object.values(ids).sort());
    for (const a of accounts) {
      expect(a.status).toBe("ok");
      const c = a.counts as Record<string, unknown>;
      expect(typeof c).toBe("object");
      const nums = Object.values(c);
      expect(nums.length).toBeGreaterThan(0);
      for (const n of nums) expect(typeof n).toBe("number");
      const added = Object.entries(c).filter(([k]) => /^(inserted|added|created)$/.test(k)).map(([, v]) => v as number);
      expect(added.length).toBeGreaterThan(0);
      expect(Math.max(...added)).toBeGreaterThan(0);
    }
    expect(all("SELECT 1 FROM events WHERE user_id=? AND source='google'", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM events WHERE user_id=? AND kind='assignment'", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM events WHERE user_id=? AND source='ics'", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM email_items WHERE user_id=?", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM academic_periods WHERE user_id=?", U).length).toBeGreaterThan(0);
    for (const id of Object.values(ids)) {
      expect(acct(id).last_sync_at).toBe(NOW.toISOString());
      expect(acct(id).status).toBe("active");
      expect(acct(id).last_error).toBeNull();
    }
    expect(all("SELECT 1 FROM events WHERE user_id=?", U2)).toHaveLength(0);
    expect(all("SELECT 1 FROM email_items WHERE user_id=?", U2)).toHaveLength(0);
    expect(all("SELECT 1 FROM academic_periods WHERE user_id=?", U2)).toHaveLength(0);
    expect(acct(other.id).last_sync_at).toBeNull();
  });

  it("AC-8.2 second run with the same fixtures leaves row counts and updated_at unchanged", async () => {
    await setupAll();
    expect((await run()).status).toBe("ok");
    const before = snapshot();
    expect(before.events.length).toBeGreaterThan(0);
    expect(before.mail.length).toBeGreaterThan(0);
    expect(before.periods.length).toBeGreaterThan(0);
    const res2 = await run();
    expect(res2.status).toBe("ok");
    for (const a of (res2.summary as { accounts: { counts: Record<string, number> }[] }).accounts)
      for (const [k, v] of Object.entries(a.counts))
        if (/^(inserted|added|created|updated)$/.test(k)) expect(v).toBe(0);
    expect(snapshot()).toEqual(before);
    expect(before.events.some((e) => e.external_id)).toBe(true);
  });

  it("AC-8.3 invalid_grant and ICS HTTP 500 mark only those accounts; others still sync; result error with detail, never throws", async () => {
    const ids = await setupAll();
    db.prepare("UPDATE linked_accounts SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(ids.g2);
    refreshReply = { status: 400, body: { error: "invalid_grant" } };
    ics = { status: 500, body: "boom" };
    const res = await run();
    expect(res.status).toBe("error");
    const s = res.summary as { error: string; accounts: { id: string; status: string }[] };
    expect(typeof s.error).toBe("string");
    expect(s.accounts.find((a) => a.id === ids.g2)?.status).toBe("error");
    expect(s.accounts.find((a) => a.id === ids.ics)?.status).toBe("error");
    expect(s.accounts.find((a) => a.id === ids.canvas)?.status).toBe("ok");
    expect(acct(ids.g2).status).toBe("reauth");
    expect(acct(ids.g2).last_error).toBeTruthy();
    expect(acct(ids.g2).last_error).not.toContain("SECRET");
    expect(all("SELECT 1 FROM events WHERE user_id=? AND source='google'", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM email_items WHERE user_id=? AND linked_account_id=?", U, ids.g1).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM email_items WHERE user_id=? AND linked_account_id=?", U, ids.g2)).toHaveLength(0);
    expect(acct(ids.ics).status).toBe("error");
    expect(acct(ids.ics).last_error).toBeTruthy();
    expect(acct(ids.ics).last_error).not.toContain("demo");
    for (const id of [ids.g1, ids.canvas, ids.acad]) {
      expect(acct(id).status).toBe("active");
      expect(acct(id).last_sync_at).toBe(NOW.toISOString());
    }
    expect(all("SELECT 1 FROM events WHERE user_id=? AND kind='assignment'", U).length).toBeGreaterThan(0);
    expect(all("SELECT 1 FROM academic_periods WHERE user_id=?", U).length).toBeGreaterThan(0);
  });

  it("AC-8.3 reauth accounts are skipped and listed as skipped in the summary", async () => {
    const ids = await setupAll();
    db.prepare("UPDATE linked_accounts SET status='reauth' WHERE id=?").run(ids.g2);
    const res = await run();
    expect(res.status).toBe("ok");
    const g2 = (res.summary as { accounts: { id: string; status: string }[] }).accounts.find((a) => a.id === ids.g2);
    expect(g2?.status).toBe("skipped");
    expect(acct(ids.g2).last_sync_at).toBeNull();
    expect(acct(ids.g2).status).toBe("reauth");
  });

  it("AC-8.3 a user with no linked accounts is skipped", async () => {
    const other = await addIcsAccount(db, U2, { url: "https://93.184.216.37/x.ics", label: "Other" });
    addGoogle(U2, "g9", "zed@example.com");
    const res = await run();
    expect(res.status).toBe("skipped");
    expect(acct(other.id).last_sync_at).toBeNull();
    expect(acct("g9").last_sync_at).toBeNull();
    expect(snapshot(U2)).toEqual({ events: [], mail: [], periods: [] });
  });

  it("AC-8.4 index.ts exports runSync, writePlannedSessions, PlannedSessionInput, WriteResult", () => {
    expect(typeof integrations.runSync).toBe("function");
    expect(typeof (integrations as Record<string, unknown>).writePlannedSessions).toBe("function");
    const types: [PlannedSessionInput?, WriteResult?] = [];
    expect(types).toEqual([]);
  });
});
