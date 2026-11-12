process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
}));

const ORIGIN = "https://planner.example.com";
const BASE = `${ORIGIN}/api/integrations`;
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
// IP-literal public URL: no DNS lookup needed, no network.
const SECRET_URL = "https://93.184.216.34/feeds/SECRETPATH123/cal.ics?key=SECRETQUERY456";
const req = (path: string, method = "GET", body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${BASE}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const none = undefined as never;

function seed() {
  const db = getDb();
  const ins = db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,meta,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  );
  ins.run("g1", "u1", "google", "g1", "a@gmail.com", encrypt("ACCESSSECRET"), encrypt("REFRESHSECRET"), "{}", "active", "2026-01-01T00:00:00Z");
  ins.run("g2", "u1", "google", "g2", "b@gmail.com", encrypt("ACCESS2"), encrypt("REFRESH2"), "{}", "active", "2026-02-01T00:00:00Z");
  ins.run("c1", "u1", "canvas", "c1", null, encrypt("CANVASTOKEN"), null,
    JSON.stringify({ urlEnc: encrypt(SECRET_URL), baseUrlEnc: encrypt("https://canvas.edu"), host: "93.184.216.34" }), "active", "2026-03-01T00:00:00Z");
  ins.run("i1", "u1", "ics", "i1", null, null, null, JSON.stringify({ urlEnc: encrypt(SECRET_URL), host: "93.184.216.34", label: "Club" }), "active", "2026-04-01T00:00:00Z");
  ins.run("a1", "u1", "ics", "a1", null, null, null, JSON.stringify({ kind: "academic", urlEnc: encrypt(SECRET_URL), host: "93.184.216.34" }), "active", "2026-05-01T00:00:00Z");
  ins.run("x1", "u2", "google", "x1", "z@gmail.com", encrypt("OTHER"), null, "{}", "active", "2026-01-01T00:00:00Z");
  const cal = db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,color,included) VALUES(?,?,?,?,?,?,?)");
  cal.run("cal1", "u1", "g1", "primary", "Main", "#ff0000", 1);
  cal.run("cal2", "u1", "g1", "other", "Other", "#00ff00", 1);
  cal.run("calx", "u2", "x1", "primary", "Theirs", null, 1);
  const ev = db.prepare(
    `INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end") VALUES(?,?,?,?,?,?,'2026-06-01T10:00:00.000Z','2026-06-01T11:00:00.000Z')`,
  );
  ev.run("e1", "u1", "google", "g1:primary:ev1", "cal1", "A");
  ev.run("e2", "u1", "google", "g1:primary:ev2", "cal1", "B");
  ev.run("e3", "u1", "google", "g1:other:ev3", "cal2", "C");
  ev.run("e4", "u1", "google", "g2:primary:ev4", null, "D");
  ev.run("e5", "u1", "ics", "i1:ev5", null, "E");
  const per = db.prepare(
    `INSERT INTO academic_periods(id,user_id,kind,title,"start","end",source,external_id) VALUES(?,?,?,?,?,?,?,?)`,
  );
  per.run("p1", "u1", "term", "Fall", "2026-08-25T00:00:00.000Z", "2026-12-12T00:00:00.000Z", "manual", "p1");
  per.run("px", "u2", "term", "Theirs", "2026-08-25T00:00:00.000Z", "2026-12-12T00:00:00.000Z", "manual", "px");
}

beforeEach(() => {
  h.user = me;
  const db = getDb();
  migrate(db);
  for (const t of ["events", "academic_periods", "calendars", "linked_accounts", "user_settings", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  seed();
});

describe("GET /api/integrations/accounts (AC-9.1)", () => {
  it("AC-9.1 lists own accounts with kinds, masked host, calendars and periods", async () => {
    const { GET } = await import("@/app/api/integrations/accounts/route");
    const res = await GET(req("/accounts"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const byId = Object.fromEntries(body.accounts.map((a: { id: string }) => [a.id, a]));
    expect(Object.keys(byId).sort()).toEqual(["a1", "c1", "g1", "g2", "i1"]);
    expect(byId.g1.kind).toBe("google");
    expect(byId.c1.kind).toBe("canvas");
    expect(byId.i1.kind).toBe("ics");
    expect(byId.a1.kind).toBe("academic");
    expect(byId.c1.host).toBe("93.184.216.34");
    expect(byId.g1.plannerHost).toBe(true);
    expect(byId.g2.plannerHost).toBe(false);
    expect(byId.g1.calendars).toEqual(
      expect.arrayContaining([{ id: "cal1", name: "Main", color: "#ff0000", included: true }]),
    );
    expect(body.academicPeriods).toEqual([
      { id: "p1", kind: "term", title: "Fall", start: "2026-08-25T00:00:00.000Z", end: "2026-12-12T00:00:00.000Z" },
    ]);
  });

  it("AC-9.1 response never contains tokens, URLs, *_enc or meta", async () => {
    const { GET } = await import("@/app/api/integrations/accounts/route");
    const text = JSON.stringify(await (await GET(req("/accounts"))).json());
    const seeded = (getDb().prepare("SELECT access_token_enc a, refresh_token_enc r, meta m FROM linked_accounts").all() as Record<string, string | null>[]).flatMap(
      (x) => [x.a, x.r, ...Object.entries(JSON.parse(x.m ?? "{}")).filter(([k]) => k !== "host").map(([, v]) => String(v))].filter((v): v is string => !!v && v.length > 8),
    );
    expect(seeded.length).toBeGreaterThan(0);
    for (const enc of seeded) expect(text).not.toContain(enc);
    for (const bad of ["ACCESSSECRET", "REFRESHSECRET", "CANVASTOKEN", "SECRETPATH123", "SECRETQUERY456", "_enc", "Enc", "meta", "https://", "OTHER", "Theirs", "ACCESS2", "REFRESH2", "93.184.216.34/feeds", "canvas.edu"])
      expect(text).not.toContain(bad);
  });
});

describe("auth, origin and ownership (AC-9.2)", () => {
  type Case = [string, string, string, unknown];
  const cases: Case[] = [
    ["accounts GET", "/accounts", "GET", undefined],
    ["accounts/[id] PATCH", "/accounts/g1", "PATCH", { plannerHost: true }],
    ["accounts/[id] DELETE", "/accounts/g1", "DELETE", undefined],
    ["calendars/[id] PATCH", "/calendars/cal1", "PATCH", { included: false }],
    ["canvas POST", "/canvas", "POST", { feedUrl: SECRET_URL }],
    ["ics POST", "/ics", "POST", { url: SECRET_URL }],
    ["academic POST", "/academic", "POST", { periods: [{ kind: "term", title: "T", start: "2026-01-01", end: "2026-02-01" }] }],
    ["academic DELETE", "/academic?id=p1", "DELETE", undefined],
  ];
  const load = async (name: string) => {
    if (name.startsWith("accounts/")) return import("@/app/api/integrations/accounts/[id]/route");
    if (name.startsWith("accounts")) return import("@/app/api/integrations/accounts/route");
    if (name.startsWith("calendars")) return import("@/app/api/integrations/calendars/[id]/route");
    if (name.startsWith("canvas")) return import("@/app/api/integrations/canvas/route");
    if (name.startsWith("ics")) return import("@/app/api/integrations/ics/route");
    return import("@/app/api/integrations/academic/route");
  };
  const call = async (name: string, path: string, method: string, body: unknown, origin: string | null) => {
    const mod = (await load(name)) as unknown as Record<string, (r: Request, c: unknown) => Promise<Response>>;
    const id = path.split("/")[2]?.split("?")[0] ?? "";
    return mod[method](req(path, method, body, origin), ctx(id));
  };

  const snapshot = () => {
    const db = getDb();
    return ["linked_accounts", "calendars", "events", "academic_periods", "user_settings"].map(
      (t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all(),
    );
  };

  it.each(cases)("AC-9.2 %s without session returns 401", async (name, path, method, body) => {
    h.user = null;
    expect((await call(name, path, method, body, ORIGIN)).status).toBe(401);
  });

  it.each(cases.filter((c) => c[2] !== "GET"))(
    "AC-9.2 %s with foreign Origin returns 403 forbidden",
    async (name, path, method, body) => {
      const before = snapshot();
      const res = await call(name, path, method, body, "https://evil.example.com");
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
      expect(snapshot()).toEqual(before);
    },
  );

  it("AC-9.2 state-changing call with missing Origin returns 403", async () => {
    const { DELETE } = await import("@/app/api/integrations/accounts/[id]/route");
    const res = await DELETE(req("/accounts/g1", "DELETE", undefined, null), ctx("g1"));
    expect(res.status).toBe(403);
    expect(getDb().prepare("SELECT 1 FROM linked_accounts WHERE id='g1'").get()).toBeTruthy();
  });

  it("AC-9.2 other user's account id returns 404 on PATCH and DELETE and changes nothing", async () => {
    const m = await import("@/app/api/integrations/accounts/[id]/route");
    expect((await m.PATCH(req("/accounts/x1", "PATCH", { plannerHost: true }), ctx("x1"))).status).toBe(404);
    expect((await m.DELETE(req("/accounts/x1", "DELETE"), ctx("x1"))).status).toBe(404);
    expect(getDb().prepare("SELECT 1 FROM linked_accounts WHERE id='x1'").get()).toBeTruthy();
  });

  it("AC-9.2 other user's calendar id returns 404", async () => {
    const { PATCH } = await import("@/app/api/integrations/calendars/[id]/route");
    const res = await PATCH(req("/calendars/calx", "PATCH", { included: false }), ctx("calx"));
    expect(res.status).toBe(404);
    expect(getDb().prepare("SELECT included FROM calendars WHERE id='calx'").get()).toEqual({ included: 1 });
  });

  it("AC-9.2 DELETE /academic with another user's period id returns 404 and leaves it", async () => {
    const { DELETE } = await import("@/app/api/integrations/academic/route");
    const res = await DELETE(req("/academic?id=px", "DELETE"), none);
    expect(res.status).toBe(404);
    expect(getDb().prepare("SELECT 1 FROM academic_periods WHERE id='px'").get()).toBeTruthy();
  });
});

describe("mutations and validation (AC-9.3)", () => {
  it("AC-9.3 canvas rejects http and half base/token pairs with 400 {error}", async () => {
    const { POST } = await import("@/app/api/integrations/canvas/route");
    for (const body of [
      { feedUrl: "http://93.184.216.34/f.ics" },
      { baseUrl: "https://93.184.216.34" },
      { token: "t" },
      { baseUrl: "http://93.184.216.34", token: "t" },
      {},
    ]) {
      const res = await POST(req("/canvas", "POST", body), none);
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("AC-9.3 canvas feed, ics and academic url creates return 201 {id}", async () => {
    const c = await import("@/app/api/integrations/canvas/route");
    const i = await import("@/app/api/integrations/ics/route");
    const a = await import("@/app/api/integrations/academic/route");
    const count = () => (getDb().prepare("SELECT COUNT(*) n FROM linked_accounts").get() as { n: number }).n;
    const before = count();
    for (const res of [
      await c.POST(req("/canvas", "POST", { feedUrl: SECRET_URL }), none),
      await i.POST(req("/ics", "POST", { url: SECRET_URL, label: "L" }), none),
      await a.POST(req("/academic", "POST", { url: SECRET_URL }), none),
    ]) {
      expect(res.status).toBe(201);
      expect(typeof (await res.json()).id).toBe("string");
    }
    expect(count()).toBe(before + 3);
  });

  it("AC-9.3 canvas base URL + token creates account, 201 {id}", async () => {
    const { POST } = await import("@/app/api/integrations/canvas/route");
    const res = await POST(req("/canvas", "POST", { baseUrl: "https://93.184.216.34", token: "tok" }), none);
    expect(res.status).toBe(201);
    expect(typeof (await res.json()).id).toBe("string");
  });

  it("AC-9.3 ics rejects missing or non-https url with 400", async () => {
    const { POST } = await import("@/app/api/integrations/ics/route");
    expect((await POST(req("/ics", "POST", {}), none)).status).toBe(400);
    expect((await POST(req("/ics", "POST", { url: "http://93.184.216.34/a.ics" }), none)).status).toBe(400);
  });

  it("AC-9.3 calendar included=false removes only that calendar's google events", async () => {
    const { PATCH } = await import("@/app/api/integrations/calendars/[id]/route");
    const res = await PATCH(req("/calendars/cal1", "PATCH", { included: false }), ctx("cal1"));
    expect(res.status).toBe(200);
    const db = getDb();
    expect(db.prepare("SELECT included FROM calendars WHERE id='cal1'").get()).toEqual({ included: 0 });
    expect(db.prepare("SELECT id FROM events ORDER BY id").all()).toEqual([{ id: "e3" }, { id: "e4" }, { id: "e5" }]);
    const bad = await PATCH(req("/calendars/cal2", "PATCH", { included: "no" }), ctx("cal2"));
    expect(bad.status).toBe(400);
  });

  it("AC-9.3 plannerHost stores sync.plannerAccountId in user_settings.prefs, google only", async () => {
    getDb().prepare("INSERT INTO user_settings(user_id,prefs) VALUES(?,?)").run("u1", JSON.stringify({ theme: "dark", sync: { other: 1 } }));
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    const res = await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"));
    expect(res.status).toBe(200);
    const row = getDb().prepare("SELECT prefs FROM user_settings WHERE user_id='u1'").get() as { prefs: string };
    const prefs = JSON.parse(row.prefs);
    expect(prefs.sync.plannerAccountId).toBe("g2");
    expect(prefs.theme).toBe("dark");
    expect(prefs.sync.other).toBe(1);
    const { GET } = await import("@/app/api/integrations/accounts/route");
    const body = await (await GET(req("/accounts"))).json();
    expect(body.accounts.find((a: { id: string }) => a.id === "g2").plannerHost).toBe(true);
    expect(body.accounts.find((a: { id: string }) => a.id === "g1").plannerHost).toBe(false);
    const non = await PATCH(req("/accounts/i1", "PATCH", { plannerHost: true }), ctx("i1"));
    expect(non.status).toBe(400);
  });

  it("AC-9.3 DELETE unlinks the account and its synced events", async () => {
    const fetchMock = vi.fn(async (..._a: unknown[]) => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const { DELETE } = await import("@/app/api/integrations/accounts/[id]/route");
    const res = await DELETE(req("/accounts/g1", "DELETE"), ctx("g1"));
    vi.unstubAllGlobals();
    expect(res.status).toBe(200);
    const db = getDb();
    expect(db.prepare("SELECT 1 FROM linked_accounts WHERE id='g1'").get()).toBeUndefined();
    expect(db.prepare("SELECT id FROM events ORDER BY id").all()).toEqual([{ id: "e4" }, { id: "e5" }]);
    expect(db.prepare("SELECT 1 FROM linked_accounts WHERE id='g2'").get()).toBeTruthy();
    expect(db.prepare("SELECT 1 FROM linked_accounts WHERE id='i1'").get()).toBeTruthy();
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("oauth2.googleapis.com/revoke"))).toBe(true);
  });
});

describe("manual academic periods (AC-9.4)", () => {
  const post = async (body: unknown) => {
    const { POST } = await import("@/app/api/integrations/academic/route");
    return POST(req("/academic", "POST", body), none);
  };

  it("AC-9.4 stores start at T00:00:00.000Z and end as exclusive end date + 1 day", async () => {
    const res = await post({ periods: [{ kind: "break", title: "Winter", start: "2026-12-20", end: "2027-01-03" }] });
    expect(res.status).toBe(201);
    const row = getDb().prepare(`SELECT kind,title,"start","end" FROM academic_periods WHERE title='Winter' AND user_id='u1'`).get();
    expect(row).toEqual({ kind: "break", title: "Winter", start: "2026-12-20T00:00:00.000Z", end: "2027-01-04T00:00:00.000Z" });
  });

  it("AC-9.4 single-day period (start == end) is accepted", async () => {
    const res = await post({ periods: [{ kind: "holiday", title: "Day", start: "2026-11-26", end: "2026-11-26" }] });
    expect(res.status).toBe(201);
    expect(getDb().prepare(`SELECT "end" FROM academic_periods WHERE title='Day'`).get()).toEqual({ end: "2026-11-27T00:00:00.000Z" });
  });

  it.each([
    ["start after end", { kind: "term", title: "T", start: "2026-02-01", end: "2026-01-01" }],
    ["bad kind", { kind: "party", title: "T", start: "2026-01-01", end: "2026-01-02" }],
    ["bad date format", { kind: "term", title: "T", start: "1/1/2026", end: "2026-01-02" }],
    ["impossible date", { kind: "term", title: "T", start: "2026-02-30", end: "2026-03-02" }],
    ["empty title", { kind: "term", title: " ", start: "2026-01-01", end: "2026-01-02" }],
  ])("AC-9.4 %s returns 400 and stores nothing", async (_n, p) => {
    const res = await post({ periods: [p] });
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(getDb().prepare("SELECT COUNT(*) n FROM academic_periods WHERE user_id='u1'").get()).toEqual({ n: 1 });
  });

  it("AC-9.4 POST /academic rejects http url and empty bodies with 400", async () => {
    const before = () => getDb().prepare("SELECT COUNT(*) n FROM linked_accounts").get();
    const b = before();
    for (const body of [{ url: "http://93.184.216.34/a.ics" }, {}, { periods: [] }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(before()).toEqual(b);
  });

  it("AC-9.4 DELETE /academic?id removes own period", async () => {
    const { DELETE } = await import("@/app/api/integrations/academic/route");
    const res = await DELETE(req("/academic?id=p1", "DELETE"), none);
    expect(res.status).toBe(200);
    expect(getDb().prepare("SELECT 1 FROM academic_periods WHERE id='p1'").get()).toBeUndefined();
  });
});
