import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { syncGmail } from "@/lib/integrations/google/gmail";

type Db = ReturnType<typeof openDb>;
const FX = join(__dirname, "fixtures/google/gmail");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const U = "u-1";
const ACC = "acc-1";
const EMAIL = "alex.rivera@example.com";
const NOW = new Date("2026-03-08T12:00:00.000Z");
const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";

let db: Db;
let calls: { method: string; url: string }[] = [];
type Reply = { status?: number; body: string; headers?: Record<string, string> };
let route: (u: URL) => Reply | undefined;

function stub() {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ method: init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET"), url });
    const r = route(new URL(url));
    if (!r) return new Response("{}", { status: 500 });
    return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": "application/json", ...r.headers } });
  });
}
const msgFx = (u: URL) => {
  const m = u.pathname.match(/\/messages\/([^/]+)$/);
  return m ? { body: fx(`message-${m[1]}.json`) } : undefined;
};
const meta = () => JSON.parse((db.prepare("SELECT meta FROM linked_accounts WHERE id=?").get(ACC) as { meta: string }).meta);
const items = () => db.prepare("SELECT * FROM email_items ORDER BY message_id").all() as Record<string, string | null>[];
const listCalls = () => calls.filter((c) => /\/messages\?/.test(c.url));
const metaRaw = () => (db.prepare("SELECT meta FROM linked_accounts WHERE id=?").get(ACC) as { meta: string | null }).meta;
const msgGets = () => calls.filter((c) => /\/messages\/m\d/.test(c.url));

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g-1", EMAIL, "Alex", "p", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,'google',?,?,?,?,?,'active')",
  ).run(ACC, U, "sub-1", EMAIL, encrypt("at"), encrypt("rt"), "2099-01-01T00:00:00.000Z");
  route = () => undefined;
  stub();
});

function fullRoute(u: URL): Reply | undefined {
  if (u.pathname.endsWith("/messages") && !u.searchParams.get("pageToken")) return { body: fx("list-page1.json") };
  if (u.pathname.endsWith("/messages")) return { body: fx("list-page2.json") };
  if (u.pathname.endsWith("/profile")) return { body: fx("profile.json") };
  return msgFx(u);
}


const FAIL = (status: number): Reply => ({ status, body: "{}", headers: { "retry-after": "0" } });
const ids = () => items().map((r) => r.message_id);
function withMsg(bad: string, status: number, base: (u: URL) => Reply | undefined) {
  return (u: URL) => (u.pathname.endsWith(`/messages/${bad}`) ? FAIL(status) : base(u));
}
function histRoute(u: URL): Reply | undefined {
  if (u.pathname.endsWith("/history")) return { body: fx(u.searchParams.get("pageToken") ? "history-page2.json" : "history-page1.json") };
  return msgFx(u);
}

describe("syncGmail errors", () => {
  it("AC-E1 deleted message (404) is skipped, others stored, historyId advances", async () => {
    route = withMsg("m2", 404, fullRoute);
    const res = await syncGmail(db, U, ACC, { now: NOW });
    expect(res.inserted).toBe(2);
    expect(ids()).toEqual(["m1", "m3"]);
    expect(meta().historyId).toBe("6000");
  });

  it("AC-E2 persistent 500 on one message: others stored, rejects with failed:1, historyId not advanced", async () => {
    route = withMsg("m2", 500, fullRoute);
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    expect(ids()).toEqual(["m1", "m3"]);
    expect(metaRaw() == null || JSON.parse(metaRaw()!).historyId === undefined).toBe(true);
  });

  it("AC-E2 history run with 429 on m3: rejects failed:1, old historyId and meta kept", async () => {
    db.prepare("UPDATE linked_accounts SET meta=? WHERE id=?").run(JSON.stringify({ historyId: "1", keep: "me" }), ACC);
    route = withMsg("m3", 429, histRoute);
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    expect(ids()).toEqual(["m4"]);
    expect(meta()).toMatchObject({ historyId: "1", keep: "me" });
  });

  it("AC-E3 next run stores the previously failed message and advances historyId", async () => {
    route = withMsg("m2", 500, fullRoute);
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    route = fullRoute;
    const res = await syncGmail(db, U, ACC, { now: NOW });
    expect(res.inserted).toBe(1);
    expect(ids()).toEqual(["m1", "m2", "m3"]);
    expect(meta().historyId).toBe("6000");
  });

  it("AC-E3 history variant: retry after failure stores m3 and advances historyId, keep preserved", async () => {
    db.prepare("UPDATE linked_accounts SET meta=? WHERE id=?").run(JSON.stringify({ historyId: "1", keep: "me" }), ACC);
    route = withMsg("m3", 429, histRoute);
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    route = histRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    expect(ids()).toEqual(["m3", "m4"]);
    expect(meta()).toMatchObject({ historyId: "6100", keep: "me" });
  });

  it("AC-E4 full fetch reads the profile before the first message list call", async () => {
    route = fullRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    const p = calls.findIndex((c) => /\/profile(\?|$)/.test(c.url));
    const l = calls.findIndex((c) => /\/messages\?/.test(c.url));
    expect(p).toBeGreaterThanOrEqual(0);
    expect(l).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(l);
  });
});
