import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { addIcsAccount } from "@/lib/integrations/ics-source";
import { runSync } from "@/lib/integrations";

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
beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  seedUser(U);
  ics = { status: 200, body: ICS_BODY };
  refreshReply = { status: 200, body: { access_token: "new", expires_in: 3600 } };
  stub();
});
afterEach(() => vi.unstubAllGlobals());

const MSG = "stored credentials could not be decrypted; reconnect this account";

async function scenario(col: "refresh_token_enc" | "access_token_enc", expires: string) {
  addGoogle(U, "gA", PRIMARY);
  db.prepare(`UPDATE linked_accounts SET ${col}='garbage', expires_at=? WHERE id='gA'`).run(expires);
  const other = await addIcsAccount(db, U, { url: ICS_URL, label: "Club" });
  const res = await run();
  const s = res.summary as { accounts: { id: string; status: string }[] };
  expect(acct("gA").status).toBe("reauth");
  expect(acct("gA").last_error).toBe(MSG);
  expect(s.accounts.find((a) => a.id === "gA")?.status).toBe("error");
  expect(s.accounts.find((a) => a.id === "gA")?.status).not.toBe("ok");
  expect(acct(other.id).status).toBe("active");
  expect(acct(other.id).last_sync_at).toBe(NOW.toISOString());
  const res2 = await run();
  const s2 = res2.summary as { accounts: { id: string; status: string }[] };
  expect(s2.accounts.find((a) => a.id === "gA")?.status).toBe("skipped");
  expect(acct("gA").status).toBe("reauth");
}

describe("runSync with undecryptable credentials", () => {
  it("DC-1 corrupt refresh token on expired access: reauth, others synced", async () => {
    await scenario("refresh_token_enc", "2000-01-01T00:00:00.000Z");
  });
  it("DC-2 corrupt access token with valid expiry: reauth, others synced", async () => {
    await scenario("access_token_enc", "2099-01-01T00:00:00.000Z");
  });
});
