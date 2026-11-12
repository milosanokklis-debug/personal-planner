import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addCanvasAccount, syncCanvas } from "@/lib/integrations/canvas";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, string>;
const FX = join(__dirname, "fixtures/canvas");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const NOW = new Date("2026-09-01T12:00:00Z");
const U = "u-1";
const FEED = "https://lms.example.edu/feeds/calendars/user_demo_feed.ics";
const BASE = "https://lms.example.edu";
const TOKEN = "tok-demo-9876";
const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const priv = async () => [{ address: "10.0.0.5", family: 4 }];

let db: Db;
let calls: { url: string; init?: RequestInit }[];

function stub(h: (url: string, init?: RequestInit) => { status?: number; body: string; headers?: Record<string, string> }) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    const r = h(url, init);
    return new Response(r.body, { status: r.status ?? 200, headers: r.headers });
  });
}
const feedStub = (body: () => string) => stub(() => ({ body: body() }));

function expectNoSecrets() {
  const all = JSON.stringify(db.prepare("SELECT * FROM linked_accounts").all());
  for (const secret of [FEED, "user_demo_feed", TOKEN]) expect(all).not.toContain(secret);
}
const events = () =>
  db.prepare("SELECT * FROM events WHERE user_id=? ORDER BY external_id").all(U) as Row[];
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  stub(() => ({ status: 404, body: "" }));
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g1", "a@b.c", "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
});
afterEach(() => vi.unstubAllGlobals());

describe("Canvas feed", () => {
  it("AC-7.1 imports assignments (kind assignment, start=due, end=due+15min) and other items as events", async () => {
    feedStub(() => fx("feed.ics"));
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED, lookup: pub });
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res).toMatchObject({ status: "ok", added: 3, updated: 0, removed: 0 });
    const rows = events();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.source).toBe("canvas");
      expect(r.external_id.startsWith(`${id}:`)).toBe(true);
    }
    const byUrl = rows.filter((r) => r.kind === "assignment");
    expect(byUrl.map((r) => r.title).sort()).toEqual(["Essay 1 [DEMO 101]", "Linked by url"]);
    const essay = byUrl.find((r) => r.title.startsWith("Essay"))!;
    expect(essay.start).toBe("2026-10-15T23:59:00.000Z");
    expect(essay.end).toBe(new Date(Date.parse(essay.start) + 15 * 60000).toISOString());
    expect(JSON.parse(essay.raw).html_url).toBe("https://lms.example.edu/courses/9/assignments/123");
    expect(rows.filter((r) => r.kind === "event").map((r) => r.title)).toEqual(["Review session"]);
  });

  it("AC-7.1 rerun is idempotent: same counts and unchanged updated_at", async () => {
    feedStub(() => fx("feed.ics"));
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED, lookup: pub });
    await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    const before = events().map((r) => [r.external_id, r.updated_at]);
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res).toMatchObject({ status: "ok", added: 0, updated: 0, removed: 0 });
    expect(events().map((r) => [r.external_id, r.updated_at])).toEqual(before);
  });

  it("AC-7.1 items gone from the feed are removed", async () => {
    let body = fx("feed.ics");
    feedStub(() => body);
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED, lookup: pub });
    await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    body = fx("feed-after.ics");
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res).toMatchObject({ status: "ok", removed: 2 });
    expect(events()).toHaveLength(1);
  });

  it("AC-7.1 feed refusal and HTTP error set last_error without throwing", async () => {
    feedStub(() => fx("feed.ics"));
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED, lookup: pub });
    const refused = await syncCanvas(db, U, id, { now: NOW, lookup: priv });
    expect(refused.status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
    expectNoSecrets();
    stub(() => ({ status: 404, body: "" }));
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
    expectNoSecrets();
  });
});

describe("Canvas REST", () => {
  const rest = (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/api/v1/courses") return { body: fx("courses.json") };
    if (u.pathname === "/api/v1/courses/9/assignments") {
      return u.searchParams.get("page") === "2"
        ? { body: fx("assignments-page2.json") }
        : {
            body: fx("assignments.json"),
            headers: { Link: `<${BASE}/api/v1/courses/9/assignments?bucket=future&per_page=100&page=2>; rel="next"` },
          };
    }
    if (u.pathname === "/api/v1/planner/items") return { body: fx("planner.json") };
    if (u.pathname === "/api/v1/calendar_events") return { body: fx("calendar-events.json") };
    return { status: 404, body: "" };
  };

  it("AC-7.2 calls documented endpoints with Bearer auth and per_page=100", async () => {
    stub(rest);
    const { id } = await addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub });
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("ok");
    const urls = calls.map((c) => new URL(c.url));
    const has = (p: string, q?: [string, string]) =>
      urls.some((u) => u.pathname === p && (!q || u.searchParams.get(q[0]) === q[1]));
    expect(has("/api/v1/courses", ["enrollment_state", "active"])).toBe(true);
    expect(has("/api/v1/courses/9/assignments", ["bucket", "future"])).toBe(true);
    expect(has("/api/v1/planner/items")).toBe(true);
    expect(has("/api/v1/calendar_events", ["type", "event"])).toBe(true);
    expect(urls.every((u) => u.searchParams.get("per_page") === "100")).toBe(true);
    for (const c of calls) expect(new Headers(c.init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("AC-7.2 follows Link rel=next and stores assignments keyed by assignment id", async () => {
    stub(rest);
    const { id } = await addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub });
    await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    const asg = events().filter((r) => r.kind === "assignment");
    expect(asg.map((r) => r.external_id).sort()).toEqual(
      [123, 789, 790].map((n) => `${id}:assignment:${n}`),
    );
    const ev = events().filter((r) => r.title === "Review session");
    expect(ev).toHaveLength(1);
    expect(ev[0].kind).toBe("event");
    expect(JSON.parse(ev[0].raw).html_url).toBe("https://lms.example.edu/calendar?event_id=77");
    const lab = asg.find((r) => r.external_id.endsWith(":790"))!;
    expect(lab.start).toBe("2026-11-09T04:59:00.000Z");
    expect(lab.end).toBe(new Date(Date.parse(lab.start) + 15 * 60000).toISOString());
    expect(JSON.parse(lab.raw).html_url).toBe("https://lms.example.edu/courses/9/assignments/790");
  });

  it("AC-7.2 never follows a next link to another host", async () => {
    stub((url) =>
      new URL(url).pathname === "/api/v1/courses/9/assignments"
        ? { body: "[]", headers: { Link: `<https://evil.example.net/api/v1/x?page=2>; rel="next"` } }
        : rest(url),
    );
    const { id } = await addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub });
    await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(calls.some((c) => new URL(c.url).host === "evil.example.net")).toBe(false);
  });

  it("AC-7.2 same assignment from feed and REST is not duplicated", async () => {
    stub((url) => (url.includes("/feeds/") ? { body: fx("feed.ics") } : rest(url)));
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED, baseUrl: BASE, token: TOKEN, lookup: pub });
    await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(events()).toHaveLength(5);
    const essay = events().filter((r) => r.kind === "assignment" && r.title.startsWith("Essay"));
    expect(essay).toHaveLength(1);
    expect(essay[0].external_id).toBe(`${id}:assignment:123`);
  });

  it("AC-7.2 401 sets status reauth and last_error without throwing", async () => {
    stub(() => ({ status: 401, body: "{}" }));
    const { id } = await addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub });
    const res = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("error");
    expect(acct(id).status).toBe("reauth");
    expect(acct(id).last_error).toBeTruthy();
    expectNoSecrets();
  });
});

describe("Canvas account validation and secrecy", () => {
  const dump = () => JSON.stringify(db.prepare("SELECT * FROM linked_accounts").all());

  it("AC-7.5 stores feed URL and token only encrypted", async () => {
    await addCanvasAccount(db, U, { feedUrl: FEED, baseUrl: BASE, token: TOKEN, lookup: pub });
    const row = db.prepare("SELECT * FROM linked_accounts").get() as Row;
    expect(row.provider).toBe("canvas");
    expect(JSON.parse(row.meta).urlEnc).toBeTruthy();
    expect(row.access_token_enc).toBeTruthy();
    const all = dump();
    for (const secret of [FEED, "user_demo_feed", TOKEN]) expect(all).not.toContain(secret);
  });

  it("AC-7.5 rejects bad input before saving anything", async () => {
    const bad: { feedUrl?: string; baseUrl?: string; token?: string }[] = [
      { feedUrl: "http://lms.example.edu/feed.ics" },
      { feedUrl: "https://10.0.0.1/feed.ics" },
      { baseUrl: BASE },
      { token: TOKEN },
      { baseUrl: "http://lms.example.edu", token: TOKEN },
      {},
    ];
    for (const b of bad) await expect(addCanvasAccount(db, U, { ...b, lookup: pub })).rejects.toThrow();
    await expect(addCanvasAccount(db, U, { feedUrl: FEED, lookup: priv })).rejects.toThrow();
    expect(db.prepare("SELECT count(*) c FROM linked_accounts").get()).toEqual({ c: 0 });
  });

  it("AC-7.5 accepts webcal:// feeds by converting to https", async () => {
    const { id } = await addCanvasAccount(db, U, { feedUrl: FEED.replace("https:", "webcal:"), lookup: pub });
    expect(acct(id).provider).toBe("canvas");
  });
});
