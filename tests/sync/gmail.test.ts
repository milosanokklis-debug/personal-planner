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
type Reply = { status?: number; body: string };
let route: (u: URL) => Reply | undefined;

function stub() {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ method: init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET"), url });
    const r = route(new URL(url));
    if (!r) return new Response("{}", { status: 500 });
    return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}
const msgFx = (u: URL) => {
  const m = u.pathname.match(/\/messages\/([^/]+)$/);
  return m ? { body: fx(`message-${m[1]}.json`) } : undefined;
};
const meta = () => JSON.parse((db.prepare("SELECT meta FROM linked_accounts WHERE id=?").get(ACC) as { meta: string }).meta);
const items = () => db.prepare("SELECT * FROM email_items ORDER BY message_id").all() as Record<string, string | null>[];
const listCalls = () => calls.filter((c) => /\/messages\?/.test(c.url));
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

describe("syncGmail", () => {
  it("AC-6.1 no historyId: newer_than:30d paged fetch, metadata format, stored fields, historyId saved", async () => {
    route = fullRoute;
    const res = await syncGmail(db, U, ACC, { now: NOW });
    expect(res).toMatchObject({ inserted: 3, updated: 0, unchanged: 0 });
    const lc = listCalls();
    expect(lc).toHaveLength(2);
    const u0 = new URL(lc[0].url);
    expect(u0.searchParams.get("q")).toBe("newer_than:30d");
    expect(u0.searchParams.get("maxResults")).toBe("100");
    expect(new URL(lc[1].url).searchParams.get("pageToken")).toBe("PAGE2");
    const gets = msgGets();
    expect(gets).toHaveLength(3);
    const g = new URL(gets[0].url);
    expect(g.searchParams.get("format")).toBe("metadata");
    expect(g.searchParams.getAll("metadataHeaders")).toEqual(["From", "Subject", "Date"]);
    expect(meta().historyId).toBe("6000");

    const m1 = items().find((r) => r.message_id === "m1")!;
    expect(m1.thread_id).toBe("t1");
    expect(m1.sender).toBe("Prof. Dana Whitfield <dana.whitfield@example.edu>");
    expect(m1.subject).toBe("Essay reminder");
    expect(m1.received_at).toBe("2026-03-04T16:00:00.000Z");
    expect(m1.snippet).toBe("Don't forget: essay due Friday 11:59pm & bring notes");
    expect(m1.link_url).toBe(`https://mail.google.com/mail/?authuser=${encodeURIComponent(EMAIL)}#all/m1`);
    const ex = JSON.parse(m1.extracted!);
    expect(ex[0].kind).toBe("deadline");
    expect(new Date(ex[0].date).toISOString()).toBe("2026-03-07T04:59:00.000Z");
    expect(JSON.parse(items().find((r) => r.message_id === "m2")!.extracted!)).toEqual([]);
  });

  it("AC-6.1 caps the initial import at 500 messages", async () => {
    route = (u) => {
      if (u.pathname.endsWith("/messages")) {
        const p = Number(u.searchParams.get("pageToken") ?? "0");
        const messages = Array.from({ length: 100 }, (_, i) => ({ id: `m${p * 100 + i + 1000}`, threadId: "t" }));
        return { body: JSON.stringify({ messages, nextPageToken: String(p + 1) }) };
      }
      if (u.pathname.endsWith("/profile")) return { body: fx("profile.json") };
      const id = u.pathname.split("/").pop()!;
      return { body: fx("message-m2.json").replace('"id":"m2"', `"id":"${id}"`) };
    };
    const res = await syncGmail(db, U, ACC, { now: NOW });
    expect(res.inserted).toBe(500);
    expect(items()).toHaveLength(500);
    expect(msgGets()).toHaveLength(500);
  });

  it("AC-6.2 stored historyId: history.list messageAdded, paged, fetches only new messages", async () => {
    route = fullRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    calls.length = 0;
    route = (u) => {
      if (u.pathname.endsWith("/history")) return { body: fx(u.searchParams.get("pageToken") ? "history-page2.json" : "history-page1.json") };
      if (u.pathname.endsWith("/profile")) return { body: fx("profile-after.json") };
      return msgFx(u);
    };
    const res = await syncGmail(db, U, ACC, { now: NOW });
    const h = calls.filter((c) => /\/history\?/.test(c.url));
    expect(h).toHaveLength(2);
    const hu = new URL(h[0].url);
    expect(hu.searchParams.get("startHistoryId")).toBe("6000");
    expect(hu.searchParams.get("historyTypes")).toBe("messageAdded");
    expect(new URL(h[1].url).searchParams.get("pageToken")).toBe("H2");
    expect(listCalls()).toHaveLength(0);
    const fetched = msgGets().map((c) => c.url.split("/").pop()!.split("?")[0]);
    expect(fetched.sort()).toEqual(["m4"]);
    expect(res.inserted).toBe(1);
    expect(items().map((r) => r.message_id)).toContain("m4");
    expect(meta().historyId).toBe("6100");
  });

  it("AC-6.2 history 404 resets to the 30-day full fetch", async () => {
    db.prepare("UPDATE linked_accounts SET meta=? WHERE id=?").run(JSON.stringify({ historyId: "1", keep: "me" }), ACC);
    route = (u) => (u.pathname.endsWith("/history") ? { status: 404, body: fx("history-404.json") } : fullRoute(u));
    const res = await syncGmail(db, U, ACC, { now: NOW });
    expect(res.inserted).toBe(3);
    const hist = calls.filter((c) => /\/history\?/.test(c.url));
    expect(hist).toHaveLength(1);
    expect(new URL(hist[0].url).searchParams.get("startHistoryId")).toBe("1");
    expect(calls.indexOf(hist[0])).toBeLessThan(calls.indexOf(listCalls()[0]));
    expect(new URL(listCalls()[0].url).searchParams.get("q")).toBe("newer_than:30d");
    expect(meta()).toMatchObject({ historyId: "6000", keep: "me" });
  });

  it("AC-6.2 rerun with no new history leaves rows and updated_at unchanged", async () => {
    route = fullRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    const before = items();
    route = (u) => (u.pathname.endsWith("/history") ? { body: fx("history-empty.json") } : u.pathname.endsWith("/profile") ? { body: fx("profile.json") } : undefined);
    calls.length = 0;
    const res = await syncGmail(db, U, ACC, { now: new Date("2026-03-09T12:00:00.000Z") });
    expect(res.inserted).toBe(0);
    expect(msgGets()).toHaveLength(0);
    expect(items()).toEqual(before);
  });

  it("AC-6.2 rerun re-adding an already-stored message leaves rows and updated_at unchanged", async () => {
    route = fullRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    const before = items();
    route = (u) => (u.pathname.endsWith("/history") ? { body: fx("history-readd.json") } : u.pathname.endsWith("/profile") ? { body: fx("profile.json") } : msgFx(u));
    const res = await syncGmail(db, U, ACC, { now: new Date("2026-03-09T12:00:00.000Z") });
    expect(res.inserted).toBe(0);
    expect(items()).toEqual(before);
  });

  it("AC-6.3 only GET requests to gmail users/me messages, history, profile", async () => {
    route = fullRoute;
    await syncGmail(db, U, ACC, { now: NOW });
    route = (u) => (u.pathname.endsWith("/history") ? { body: fx("history-page2.json") } : u.pathname.endsWith("/profile") ? { body: fx("profile-after.json") } : msgFx(u));
    await syncGmail(db, U, ACC, { now: NOW });
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.method.toUpperCase()).toBe("GET");
      expect(c.url.startsWith(BASE)).toBe(true);
      expect(c.url.slice(BASE.length)).toMatch(/^(messages|history|profile)([/?]|$)/);
    }
  });
});
