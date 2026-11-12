process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

type U = { id: string; email: string; name: string | null; picture: string | null };
const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const u1: U = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const u2: U = { id: "u2", email: "u2@x.test", name: "U2", picture: null };

const req = (method: string, path: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const row = (id: string) => getDb().prepare("SELECT * FROM goals WHERE id=?").get(id) as Record<string, unknown> | undefined;
const count = () => (getDb().prepare("SELECT COUNT(*) c FROM goals").get() as { c: number }).c;

const valid = {
  kind: "gym",
  title: "Gym",
  duration_min: 60,
  frequency: "3x/week",
  preferred_times: { days: [0, 2, 4], windows: [{ from: "07:00", to: "09:00" }] },
  constraints: [{ type: "not_before", time: "07:00" }],
};

const routes = () => import("@/app/api/goals/route");
const idRoutes = () => import("@/app/api/goals/[id]/route");

async function seed(userId = "u1", over: Record<string, unknown> = {}) {
  const prev = h.user;
  h.user = userId === "u1" ? u1 : u2;
  const { POST } = await routes();
  const res = await POST(req("POST", "/api/goals", { ...valid, ...over }));
  h.user = prev;
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string };
}

beforeEach(() => {
  h.user = u1;
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM goals").run();
  db.prepare("DELETE FROM users").run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
});

describe("parseFrequency", () => {
  it("AC-1.2 accepts daily, weekly, once and n x/week", async () => {
    const { parseFrequency } = await import("@/lib/goals/schema");
    expect(parseFrequency("daily")).toEqual({ perWeek: 7 });
    expect(parseFrequency("weekly")).toEqual({ perWeek: 1 });
    expect(parseFrequency("once")).toEqual({ once: true });
    expect(parseFrequency("3x/week")).toEqual({ perWeek: 3 });
    expect(parseFrequency("14x/week")).toEqual({ perWeek: 14 });
  });
  it.each(["15x/week", "0x/week", "", "x/week", "3x/day", "weekly "])("AC-1.2 rejects %j", async (s) => {
    const { parseFrequency } = await import("@/lib/goals/schema");
    expect(parseFrequency(s)).toBeNull();
  });
});

describe("parseGoalRow", () => {
  it("AC-1.1 invalid JSON in DB decodes to null without throwing", async () => {
    const { parseGoalRow } = await import("@/lib/goals");
    const r = { id: "g", user_id: "u1", kind: "gym", title: "t", preferred_times: "{nope", constraints: "[bad" };
    let out: Record<string, unknown> | undefined;
    expect(() => {
      out = parseGoalRow(r as never) as unknown as Record<string, unknown>;
    }).not.toThrow();
    expect(out?.preferred_times).toBeNull();
    expect(out?.constraints).toBeNull();
  });
});

describe("POST /api/goals", () => {
  it("AC-1.1 creates a row with documented text/JSON shape and returns 201 decoded", async () => {
    const { POST } = await routes();
    const res = await POST(req("POST", "/api/goals", valid));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.title).toBe("Gym");
    expect(body.preferred_times).toEqual(valid.preferred_times);
    expect(body.constraints).toEqual(valid.constraints);
    const r = row(body.id)!;
    expect(r.user_id).toBe("u1");
    expect(r.kind).toBe("gym");
    expect(r.duration_min).toBe(60);
    expect(r.frequency).toBe("3x/week");
    expect(typeof r.preferred_times).toBe("string");
    expect(JSON.parse(r.preferred_times as string)).toEqual(valid.preferred_times);
    expect(typeof r.constraints).toBe("string");
    expect(JSON.parse(r.constraints as string)).toEqual(valid.constraints);
    expect(r.active).toBe(1);
  });

  const bad: [string, Record<string, unknown>][] = [
    ["unknown kind", { kind: "party" }],
    ["empty title", { title: "" }],
    ["0x/week", { frequency: "0x/week" }],
    ["duration 0", { duration_min: 0 }],
    ["bad deadline", { deadline: "2026-13-45" }],
    ["malformed constraint", { constraints: [{ type: "not_before", time: "25:99" }] }],
    ["unknown constraint type", { constraints: [{ type: "whenever", time: "07:00" }] }],
    ["title 121 chars", { title: "x".repeat(121) }],
    ["duration 4", { duration_min: 4 }],
    ["duration 721", { duration_min: 721 }],
    ["frequency 15x/week", { frequency: "15x/week" }],
    ["priority 4", { priority: 4 }],
    ["notes 1001 chars", { notes: "x".repeat(1001) }],
    ["preferred_times day 9", { preferred_times: { days: [9], windows: [{ from: "07:00", to: "09:00" }] } }],
    ["preferred_times window from 25:00", { preferred_times: { days: [0], windows: [{ from: "25:00", to: "09:00" }] } }],
  ];
  it.each(bad)("AC-1.2 POST %s gives 400 {error} and no row", async (_n, over) => {
    const { POST } = await routes();
    const res = await POST(req("POST", "/api/goals", { ...valid, ...over }));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(count()).toBe(0);
  });
  it("AC-1.2 POST non-object JSON array body gives 400 and no row", async () => {
    const { POST } = await routes();
    const res = await POST(req("POST", "/api/goals", [valid]));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(count()).toBe(0);
  });
  it("AC-1.2 POST invalid JSON body gives 400 and no row", async () => {
    const { POST } = await routes();
    const res = await POST(
      new Request(`${ORIGIN}/api/goals`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: "{not json",
      }),
    );
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(count()).toBe(0);
  });

  it("AC-1.3 unauthenticated gives 401", async () => {
    h.user = null;
    const { POST } = await routes();
    expect((await POST(req("POST", "/api/goals", valid))).status).toBe(401);
    expect(count()).toBe(0);
  });
  it("AC-1.3 wrong Origin gives 403", async () => {
    const { POST } = await routes();
    expect((await POST(req("POST", "/api/goals", valid, "https://evil.example.com"))).status).toBe(403);
    expect(count()).toBe(0);
  });
  it("AC-1.3 POST with no Origin and no Sec-Fetch-Site gives 403", async () => {
    const { POST } = await routes();
    expect((await POST(req("POST", "/api/goals", valid, null))).status).toBe(403);
    expect(count()).toBe(0);
  });
  it("AC-1.3 POST ignores client user_id and stores the row under the signed-in user", async () => {
    const { POST } = await routes();
    const res = await POST(req("POST", "/api/goals", { ...valid, user_id: "u2" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(row(body.id)!.user_id).toBe("u1");
  });
});

describe("PATCH /api/goals/[id]", () => {
  it("AC-1.1 updates fields and returns the decoded goal", async () => {
    const g = await seed();
    const { PATCH } = await idRoutes();
    const res = await PATCH(req("PATCH", `/api/goals/${g.id}`, { title: "Lift", constraints: [] }), ctx(g.id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.title).toBe("Lift");
    expect(body.constraints).toEqual([]);
    expect(row(g.id)!.title).toBe("Lift");
  });

  const bad: [string, Record<string, unknown>][] = [
    ["unknown kind", { kind: "party" }],
    ["empty title", { title: "" }],
    ["0x/week", { frequency: "0x/week" }],
    ["duration 0", { duration_min: 0 }],
    ["bad deadline", { deadline: "nope" }],
    ["malformed constraint", { constraints: [{ type: "shift", days: [9] }] }],
  ];
  it.each(bad)("AC-1.2 PATCH %s gives 400 {error} and row unchanged", async (_n, patch) => {
    const g = await seed();
    const before = row(g.id);
    const { PATCH } = await idRoutes();
    const res = await PATCH(req("PATCH", `/api/goals/${g.id}`, patch), ctx(g.id));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(row(g.id)).toEqual(before);
  });

  it("AC-1.3 PATCH with client user_id does not change owner", async () => {
    const g = await seed();
    const { PATCH } = await idRoutes();
    const res = await PATCH(req("PATCH", `/api/goals/${g.id}`, { title: "Lift", user_id: "u2" }), ctx(g.id));
    expect(res.status).toBe(200);
    expect(row(g.id)!.user_id).toBe("u1");
  });
  it("AC-1.3 other user's goal gives 404 and is untouched", async () => {
    const g = await seed("u2");
    const before = row(g.id);
    const { PATCH } = await idRoutes();
    const res = await PATCH(req("PATCH", `/api/goals/${g.id}`, { title: "Hacked" }), ctx(g.id));
    expect(res.status).toBe(404);
    expect(row(g.id)).toEqual(before);
  });
  it("AC-1.3 unauthenticated 401 and wrong Origin 403", async () => {
    const g = await seed();
    const before = row(g.id);
    const { PATCH } = await idRoutes();
    expect((await PATCH(req("PATCH", `/api/goals/${g.id}`, { title: "x" }, "https://evil.example.com"), ctx(g.id))).status).toBe(403);
    h.user = null;
    expect((await PATCH(req("PATCH", `/api/goals/${g.id}`, { title: "x" }), ctx(g.id))).status).toBe(401);
    expect(row(g.id)).toEqual(before);
  });
});

describe("GET/DELETE /api/goals/[id]", () => {
  it("AC-1.1 GET one returns the decoded goal", async () => {
    const g = await seed();
    const { GET } = await idRoutes();
    const res = await GET(req("GET", `/api/goals/${g.id}`), ctx(g.id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(g.id);
    expect(body.constraints).toEqual(valid.constraints);
  });
  it("AC-1.3 GET other user's goal gives 404; unauthenticated 401", async () => {
    const g = await seed("u2");
    const { GET } = await idRoutes();
    expect((await GET(req("GET", `/api/goals/${g.id}`), ctx(g.id))).status).toBe(404);
    h.user = null;
    expect((await GET(req("GET", `/api/goals/${g.id}`), ctx(g.id))).status).toBe(401);
  });
  it("AC-1.1 DELETE removes own goal and returns {ok:true}", async () => {
    const g = await seed();
    const { DELETE } = await idRoutes();
    const res = await DELETE(req("DELETE", `/api/goals/${g.id}`), ctx(g.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(row(g.id)).toBeUndefined();
  });
  it("AC-1.3 DELETE other user's goal gives 404 and row untouched", async () => {
    const g = await seed("u2");
    const before = row(g.id);
    const { DELETE } = await idRoutes();
    expect((await DELETE(req("DELETE", `/api/goals/${g.id}`), ctx(g.id))).status).toBe(404);
    expect(row(g.id)).toEqual(before);
  });
  it("AC-1.3 DELETE unauthenticated 401, wrong Origin 403", async () => {
    const g = await seed();
    const { DELETE } = await idRoutes();
    expect((await DELETE(req("DELETE", `/api/goals/${g.id}`, undefined, "https://evil.example.com"), ctx(g.id))).status).toBe(403);
    h.user = null;
    expect((await DELETE(req("DELETE", `/api/goals/${g.id}`), ctx(g.id))).status).toBe(401);
    expect(row(g.id)).toBeDefined();
  });
});

describe("GET /api/goals", () => {
  it("AC-1.4 tab=Necessities returns only own necessity goals, decoded", async () => {
    await seed("u1", { kind: "necessity", title: "Sleep", frequency: "daily" });
    await seed("u1", { kind: "gym", title: "Gym" });
    await seed("u1", { kind: "job", title: "Job" });
    await seed("u2", { kind: "necessity", title: "Other's" });
    const { GET } = await routes();
    const res = await GET(req("GET", "/api/goals?tab=Necessities"));
    expect(res.status).toBe(200);
    const { goals } = await res.json();
    expect(goals).toHaveLength(1);
    expect(goals[0].kind).toBe("necessity");
    expect(goals[0].title).toBe("Sleep");
    expect(goals[0].preferred_times).toEqual(valid.preferred_times);
    expect(goals[0].constraints).toEqual(valid.constraints);
  });
  it("AC-1.4 tab mapping: Goals, Jobs, Work", async () => {
    for (const kind of ["personal", "homework", "gym", "other", "necessity", "job", "work"])
      await seed("u1", { kind, title: kind });
    const { GET } = await routes();
    const kinds = async (tab: string) =>
      ((await (await GET(req("GET", `/api/goals?tab=${tab}`))).json()).goals as { kind: string }[]).map((g) => g.kind).sort();
    expect(await kinds("Goals")).toEqual(["gym", "homework", "other", "personal"]);
    expect(await kinds("Jobs")).toEqual(["job"]);
    expect(await kinds("Work")).toEqual(["work"]);
  });
  it("AC-1.3 list never includes other users' goals; unauthenticated 401", async () => {
    await seed("u2", { title: "Theirs" });
    const { GET } = await routes();
    expect((await (await GET(req("GET", "/api/goals"))).json()).goals).toEqual([]);
    h.user = null;
    expect((await GET(req("GET", "/api/goals"))).status).toBe(401);
  });
  it("AC-1.4 lib listGoals filters by tab and user", async () => {
    await seed("u1", { kind: "necessity" });
    await seed("u2", { kind: "necessity" });
    const { listGoals } = await import("@/lib/goals");
    expect(listGoals(getDb(), "u1", { tab: "Necessities" })).toHaveLength(1);
    expect(listGoals(getDb(), "u1", { tab: "Work" })).toHaveLength(0);
  });
});
