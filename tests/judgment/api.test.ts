process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { createQuestion } from "@/lib/triage/questions";
import { getTriage, upsertTriage, listRules } from "@/lib/triage/store";
import { addPriority } from "@/lib/memory/priorities";
import { getProfile, setProfile } from "@/lib/memory/profile";
import { addAccount, addEmail, addEvent, addUser } from "../fixtures/judgment/week";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

type U = { id: string; email: string; name: string | null; picture: string | null };
const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null }, plan: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/planner", async (orig) => ({
  ...(await orig<typeof import("@/lib/planner")>()),
  runPlanner: (...a: unknown[]) => h.plan(...a),
}));

const A: U = { id: "ua", email: "ua@x.test", name: "A", picture: null };
const ORIGIN = "https://planner.example.com";
const req = (path: string, method = "GET", body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const evCtx = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
const db = () => getDb();
const row = (sql: string, ...a: unknown[]) => db().prepare(sql).get(...a) as Record<string, unknown> | undefined;
const rows = (sql: string, ...a: unknown[]) => db().prepare(sql).all(...a) as Record<string, unknown>[];
const tick = () => new Promise((r) => setTimeout(r, 20));

const mkQ = (userId: string, refId: string, o: { dates?: string[]; kind?: "event" | "email" } = {}) =>
  createQuestion(db(), userId, { kind: o.kind ?? "event", refType: o.kind === "email" ? "email" : "event", refId, prompt: "Need this?", affectedDates: o.dates ?? ["2026-02-05"] })!;
const mkEv = (userId: string, key: string, title = "Robotics club social", cal = "cal-main") => {
  const id = addEvent(db(), userId, { key: `${userId}-${key}`, title, start: "2026-02-05T22:00:00Z", cal });
  upsertTriage(db(), userId, { eventId: id, class: "ask", contentHash: "h" });
  return id;
};

beforeEach(() => {
  h.user = A;
  h.plan.mockReset().mockResolvedValue({ status: "ok" });
  migrate(db());
  db().prepare("DELETE FROM users").run();
  for (const id of ["ua", "ub"]) {
    addUser(db(), id);
    addAccount(db(), id);
  }
});

const mod = {
  q: () => import("@/app/api/questions/route"),
  qid: () => import("@/app/api/questions/[id]/route"),
  tri: () => import("@/app/api/planner/triage/[eventId]/route"),
  prof: () => import("@/app/api/planner/profile/route"),
  pr: () => import("@/app/api/priorities/route"),
  prid: () => import("@/app/api/priorities/[id]/route"),
  todo: () => import("@/app/api/todos/[id]/route"),
};

type Call = (origin?: string | null) => Promise<Response>;
const surface = async (): Promise<{ reads: [string, Call][]; writes: [string, Call][] }> => ({
  reads: [
    ["GET questions", async () => (await mod.q()).GET(req("/api/questions"))],
    ["GET profile", async () => (await mod.prof()).GET(req("/api/planner/profile"))],
    ["GET priorities", async () => (await mod.pr()).GET(req("/api/priorities"))],
  ],
  writes: [
    ["POST questions/id", async (o) => (await mod.qid()).POST(req("/api/questions/x", "POST", { answer: "skip" }, o), idCtx("x"))],
    ["PATCH triage", async (o) => (await mod.tri()).PATCH(req("/api/planner/triage/x", "PATCH", { action: "skip" }, o), evCtx("x"))],
    ["PUT profile", async (o) => (await mod.prof()).PUT(req("/api/planner/profile", "PUT", { freeFloorMin: 30 }, o))],
    ["POST priorities", async (o) => (await mod.pr()).POST(req("/api/priorities", "POST", { name: "n", area: "school", weight: 3 }, o))],
    ["PATCH priorities reorder", async (o) => (await mod.pr()).PATCH(req("/api/priorities", "PATCH", { order: [] }, o))],
    ["PATCH priorities/id", async (o) => (await mod.prid()).PATCH(req("/api/priorities/x", "PATCH", { weight: 2 }, o), idCtx("x"))],
    ["DELETE priorities/id", async (o) => (await mod.prid()).DELETE(req("/api/priorities/x", "DELETE", undefined, o), idCtx("x"))],
    ["PATCH todos/id", async (o) => (await mod.todo()).PATCH(req("/api/todos/x", "PATCH", { done: true }, o), idCtx("x"))],
  ],
});

describe("AC-6.1 auth, origin and ownership", () => {
  it("AC-6.1 no session -> every route returns 401", async () => {
    h.user = null;
    const { reads, writes } = await surface();
    for (const [name, call] of [...reads, ...writes]) expect((await call()).status, name).toBe(401);
  });
  it("AC-6.1 cross-origin writes (or no origin and no same-origin fetch metadata) are rejected (403) and change nothing", async () => {
    const q = mkQ("ua", "ev-real");
    const ev = mkEv("ua", "real");
    const p = addPriority(db(), "ua", { name: "Keep", area: "school", weight: 3, rank: 1 })!;
    db().prepare("INSERT INTO todos(id,user_id,title) VALUES('tr','ua','t')").run();
    setProfile(db(), "ua", { freeFloorMin: 20 });
    const snap = () => JSON.stringify({
      q: rows("SELECT * FROM questions ORDER BY id"),
      tri: rows("SELECT * FROM event_triage ORDER BY event_id"),
      pr: rows("SELECT * FROM priorities ORDER BY id"),
      todos: rows("SELECT * FROM todos ORDER BY id"),
      rules: rows("SELECT * FROM triage_rules ORDER BY id"),
      mem: rows("SELECT * FROM memories ORDER BY id"),
      log: rows("SELECT * FROM task_log ORDER BY id"),
      prof: getProfile(db(), "ua"),
    });
    const w = (name: string, o: string | null): Call => async () => {
      const real: Record<string, () => Promise<Response>> = {
        "POST questions/id": async () => (await mod.qid()).POST(req(`/api/questions/${q.id}`, "POST", { answer: "skip" }, o), idCtx(q.id)),
        "PATCH triage": async () => (await mod.tri()).PATCH(req(`/api/planner/triage/${ev}`, "PATCH", { action: "skip" }, o), evCtx(ev)),
        "PUT profile": async () => (await mod.prof()).PUT(req("/api/planner/profile", "PUT", { freeFloorMin: 30 }, o)),
        "POST priorities": async () => (await mod.pr()).POST(req("/api/priorities", "POST", { name: "n", area: "school", weight: 3 }, o)),
        "PATCH priorities reorder": async () => (await mod.pr()).PATCH(req("/api/priorities", "PATCH", { order: [p.id] }, o)),
        "PATCH priorities/id": async () => (await mod.prid()).PATCH(req(`/api/priorities/${p.id}`, "PATCH", { weight: 2 }, o), idCtx(p.id)),
        "DELETE priorities/id": async () => (await mod.prid()).DELETE(req(`/api/priorities/${p.id}`, "DELETE", undefined, o), idCtx(p.id)),
        "PATCH todos/id": async () => (await mod.todo()).PATCH(req("/api/todos/tr", "PATCH", { done: true, actual_min: 10 }, o), idCtx("tr")),
      };
      return real[name]();
    };
    const before = snap();
    const { writes } = await surface();
    for (const o of ["https://evil.example.com", null])
      for (const [name] of writes) expect((await w(name, o)()).status, `${name} origin=${o}`).toBe(403);
    expect(snap()).toBe(before);
    expect(h.plan).not.toHaveBeenCalled();
  });
  it("AC-6.1 another user's question, event, priority and todo ids return 404 and stay untouched", async () => {
    const q = mkQ("ub", "ev-b");
    const evB = mkEv("ub", "b");
    const pB = addPriority(db(), "ub", { name: "Job", area: "job", weight: 3, rank: 1 })!;
    db().prepare("INSERT INTO todos(id,user_id,title) VALUES('tb','ub','t')").run();
    expect((await (await mod.qid()).POST(req(`/api/questions/${q.id}`, "POST", { answer: "skip" }), idCtx(q.id))).status).toBe(404);
    expect((await (await mod.tri()).PATCH(req(`/api/planner/triage/${evB}`, "PATCH", { action: "skip" }), evCtx(evB))).status).toBe(404);
    expect((await (await mod.prid()).PATCH(req(`/api/priorities/${pB.id}`, "PATCH", { weight: 1 }), idCtx(pB.id))).status).toBe(404);
    expect((await (await mod.prid()).DELETE(req(`/api/priorities/${pB.id}`, "DELETE"), idCtx(pB.id))).status).toBe(404);
    expect((await (await mod.todo()).PATCH(req("/api/todos/tb", "PATCH", { done: true }), idCtx("tb"))).status).toBe(404);
    expect(row("SELECT status FROM questions WHERE id=?", q.id)!.status).toBe("open");
    expect(getTriage(db(), "ub", evB)!.class).toBe("ask");
    expect(row("SELECT weight FROM priorities WHERE id=?", pB.id)!.weight).toBe(3);
    expect(row("SELECT done_at FROM todos WHERE id='tb'")!.done_at).toBeNull();
  });
  it("AC-6.1 GET questions lists only the caller's open questions with a count", async () => {
    mkQ("ua", "ev-a1");
    mkQ("ua", "ev-a2");
    mkQ("ub", "ev-b1");
    const res = await (await mod.q()).GET(req("/api/questions"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.count).toBe(2);
    expect(body.questions).toHaveLength(2);
    expect(body.questions.every((x: { user_id?: string }) => x.user_id === undefined || x.user_id === "ua")).toBe(true);
  });
  it("AC-6.1 GET priorities and profile are scoped to the caller", async () => {
    addPriority(db(), "ub", { name: "Secret", area: "job", weight: 5, rank: 1 });
    addPriority(db(), "ua", { name: "Mine", area: "school", weight: 4, rank: 1 });
    const body = await (await (await mod.pr()).GET(req("/api/priorities"))).json();
    const list = (body.priorities ?? body) as { name: string }[];
    expect(list.map((p) => p.name)).toEqual(["Mine"]);
    setProfile(db(), "ub", { school: "B Tech", freeFloorMin: 55 });
    const got = await (await (await mod.prof()).GET(req("/api/planner/profile"))).json();
    const p = got.profile ?? got;
    expect(p.school).not.toBe("B Tech");
    expect(p.freeFloorMin).not.toBe(55);
    expect((await (await mod.prof()).PUT(req("/api/planner/profile", "PUT", { school: "A Uni", freeFloorMin: 35 }))).status).toBe(200);
    expect(getProfile(db(), "ub")).toMatchObject({ school: "B Tech", freeFloorMin: 55 });
    expect(getProfile(db(), "ua")).toMatchObject({ school: "A Uni", freeFloorMin: 35 });
  });
});
describe("AC-6.2 answering questions", () => {
  const post = async (id: string, body: unknown) => (await mod.qid()).POST(req(`/api/questions/${id}`, "POST", body), idCtx(id));
  it.each([
    ["required", "essential"],
    ["optional", "optional"],
    ["skip", "noise"],
  ] as const)("AC-6.2 answer %s sets event class %s, answered=1 and the question answered", async (answer, cls) => {
    const ev = mkEv("ua", "e1");
    const q = mkQ("ua", ev);
    const res = await post(q.id, { answer });
    expect(res.status).toBeLessThan(300);
    const t = getTriage(db(), "ua", ev)!;
    expect([t.class, t.answered]).toEqual([cls, 1]);
    expect(row("SELECT status, answer FROM questions WHERE id=?", q.id)).toMatchObject({ status: "answered", answer });
    expect(listRules(db(), "ua")).toHaveLength(0);
  });
  it("AC-6.2 skip_all creates one rule (calendar + normalized title) and marks the event noise", async () => {
    const ev = mkEv("ua", "e1", "  Robotics   Club SOCIAL ");
    const q = mkQ("ua", ev);
    expect((await post(q.id, { answer: "skip_all" })).status).toBeLessThan(300);
    const rules = listRules(db(), "ua");
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ titleNorm: "robotics club social", class: "noise" });
    expect(rules[0].calendarId).toBeTruthy();
    expect(getTriage(db(), "ua", ev)!.class).toBe("noise");
  });
  it("AC-6.2 free text is stored as an active preference memory", async () => {
    const ev = mkEv("ua", "e1");
    const q = mkQ("ua", ev);
    await post(q.id, { answer: "optional", text: "I never go to club socials on Fridays" });
    const m = rows("SELECT kind, status, content FROM memories WHERE user_id='ua'");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ kind: "preference", status: "active" });
    expect(String(m[0].content)).toContain("club socials on Fridays");
  });
  it("AC-6.2 replans only the affected dates, asynchronously, once", async () => {
    const ev = mkEv("ua", "e1");
    const q = mkQ("ua", ev, { dates: ["2026-02-05", "2026-02-06"] });
    await post(q.id, { answer: "required" });
    await vi.waitFor(() => expect(h.plan).toHaveBeenCalledTimes(1));
    const [user, , opts] = h.plan.mock.calls[0];
    expect(user).toMatchObject({ id: "ua" });
    expect(opts).toEqual({ days: ["2026-02-05", "2026-02-06"] });
  });
  it("AC-6.2 the response does not wait for the replan, and no second concurrent replan starts", async () => {
    let release!: () => void;
    h.plan.mockImplementation(() => new Promise((r) => { release = () => r({ status: "ok" }); }));
    const e1 = mkEv("ua", "e1");
    const e2 = mkEv("ua", "e2");
    const q1 = mkQ("ua", e1);
    const q2 = mkQ("ua", e2, { dates: ["2026-02-09"] });
    const r1 = await Promise.race([post(q1.id, { answer: "required" }), tick().then(() => "hung")]);
    expect(r1).not.toBe("hung");
    await post(q2.id, { answer: "required" });
    await tick();
    expect(h.plan).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() => expect(h.plan.mock.calls.some((c) => (c[2] as { days?: string[] }).days?.includes("2026-02-09"))).toBe(true));
  });
  it("AC-6.2 a second answer to an answered question is rejected (409) and changes nothing", async () => {
    const ev = mkEv("ua", "e1");
    const q = mkQ("ua", ev);
    await post(q.id, { answer: "required" });
    const again = await post(q.id, { answer: "skip" });
    expect(again.status).toBe(409);
    expect(getTriage(db(), "ua", ev)!.class).toBe("essential");
  });
  it("AC-6.2 an invalid answer is a 400 and leaves the question open", async () => {
    const q = mkQ("ua", mkEv("ua", "e1"));
    expect((await post(q.id, { answer: "maybe" })).status).toBe(400);
    expect(row("SELECT status FROM questions WHERE id=?", q.id)!.status).toBe("open");
  });
  it("AC-6.2 skip_all on an email question creates a sender rule", async () => {
    const em = addEmail(db(), "ua", "acc-ua", { key: "1", sender: "deals@shop.test", subject: "Sale" });
    const q = mkQ("ua", em, { kind: "email" });
    expect((await post(q.id, { answer: "skip_all" })).status).toBeLessThan(300);
    expect(listRules(db(), "ua")[0]).toMatchObject({ sender: "deals@shop.test", class: "noise" });
  });
});

describe("AC-6.3 PATCH triage", () => {
  const patch = async (ev: string, action: string) => (await mod.tri()).PATCH(req(`/api/planner/triage/${ev}`, "PATCH", { action }), evCtx(ev));
  it("AC-6.3 always_required sets essential + answered", async () => {
    const ev = mkEv("ua", "e1");
    expect((await patch(ev, "always_required")).status).toBe(200);
    const t = getTriage(db(), "ua", ev)!;
    expect([t.class, t.answered]).toEqual(["essential", 1]);
  });
  it("AC-6.3 skip sets noise + answered without creating a rule", async () => {
    const ev = mkEv("ua", "e1");
    await patch(ev, "skip");
    const t = getTriage(db(), "ua", ev)!;
    expect([t.class, t.answered]).toEqual(["noise", 1]);
    expect(listRules(db(), "ua")).toHaveLength(0);
  });
  it("AC-6.3 skip_all_like_this creates exactly one rule and reclassifies matching events to noise, not others", async () => {
    const a = mkEv("ua", "e1", "Robotics club social");
    const b = mkEv("ua", "e2", "robotics  CLUB social");
    const other = mkEv("ua", "e3", "Chem exam");
    const otherCal = mkEv("ua", "e4", "Robotics club social", "cal-work");
    const theirs = mkEv("ub", "e5", "Robotics club social");
    const res = await patch(a, "skip_all_like_this");
    expect(res.status).toBe(200);
    const rules = listRules(db(), "ua");
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ titleNorm: "robotics club social", class: "noise" });
    expect(rules[0].calendarId).toBe("cal-main-ua");
    for (const ev of [a, b]) {
      const t = getTriage(db(), "ua", ev)!;
      expect([t.class, t.answered]).toEqual(["noise", 1]);
    }
    expect(getTriage(db(), "ua", other)!.class).toBe("ask");
    expect(getTriage(db(), "ua", otherCal)!.class).toBe("ask");
    expect(getTriage(db(), "ub", theirs)!.class).toBe("ask");
    expect(listRules(db(), "ub")).toHaveLength(0);
    await patch(a, "skip_all_like_this");
    expect(listRules(db(), "ua")).toHaveLength(1);
  });
  it("AC-6.3 unknown action is 400", async () => {
    expect((await patch(mkEv("ua", "e1"), "nuke")).status).toBe(400);
  });
});

describe("AC-6.4 profile and priorities", () => {
  const put = async (body: unknown) => (await mod.prof()).PUT(req("/api/planner/profile", "PUT", body));
  it("AC-6.4 profile PUT round-trips through GET", async () => {
    const res = await put({ freeFloorMin: 45, bestHours: { start: "10:00", end: "13:00" }, school: "State U" });
    expect(res.status).toBe(200);
    const got = await (await (await mod.prof()).GET(req("/api/planner/profile"))).json();
    const p = got.profile ?? got;
    expect(p.freeFloorMin).toBe(45);
    expect(p.bestHours).toEqual({ start: "10:00", end: "13:00" });
    expect(p.school).toBe("State U");
  });
  it("AC-6.4 profile PUT rejects bad times with 400 and stores nothing", async () => {
    expect((await put({ sleep: { start: "25:00" } })).status).toBe(400);
    expect((await put({ bestHours: { start: "9am", end: "noon" } })).status).toBe(400);
    expect((await put({ freeFloorMin: 99, school: "Nope U", sleep: { start: "25:00" } })).status).toBe(400);
    const after = await (await (await mod.prof()).GET(req("/api/planner/profile"))).json();
    expect((after.profile ?? after).freeFloorMin).not.toBe(99);
    expect((after.profile ?? after).school).not.toBe("Nope U");
    const got = await (await (await mod.prof()).GET(req("/api/planner/profile"))).json();
    expect((got.profile ?? got).bestHours).toEqual({ start: "09:00", end: "12:00" });
  });
  it("AC-6.4 priorities CRUD", async () => {
    const { POST, GET } = await mod.pr();
    const c = await POST(req("/api/priorities", "POST", { name: "Job", area: "job", weight: 4, notes: "shifts" }));
    expect(c.status).toBe(201);
    const made = await c.json();
    const id = (made.priority ?? made).id as string;
    expect(id).toBeTruthy();
    expect((await POST(req("/api/priorities", "POST", { name: "x", area: "job", weight: 9 }))).status).toBe(400);
    const { PATCH, DELETE } = await mod.prid();
    expect((await PATCH(req(`/api/priorities/${id}`, "PATCH", { weight: 2 }), idCtx(id))).status).toBe(200);
    expect(row("SELECT weight FROM priorities WHERE id=?", id)!.weight).toBe(2);
    expect((await PATCH(req(`/api/priorities/${id}`, "PATCH", { weight: 0 }), idCtx(id))).status).toBe(400);
    expect((await DELETE(req(`/api/priorities/${id}`, "DELETE"), idCtx(id))).status).toBe(200);
    const list = await (await GET(req("/api/priorities"))).json();
    expect(list.priorities ?? list).toHaveLength(0);
  });
  it("AC-6.4 reorder via PATCH /api/priorities {order} persists rank and ignores other users' ids", async () => {
    const p1 = addPriority(db(), "ua", { name: "One", area: "school", weight: 3, rank: 1 })!;
    const p2 = addPriority(db(), "ua", { name: "Two", area: "job", weight: 3, rank: 2 })!;
    const p3 = addPriority(db(), "ua", { name: "Three", area: "health", weight: 3, rank: 3 })!;
    const res = await (await mod.pr()).PATCH(req("/api/priorities", "PATCH", { order: [p3.id, p1.id, p2.id] }));
    expect(res.status).toBe(200);
    const list = await (await (await mod.pr()).GET(req("/api/priorities"))).json();
    expect(((list.priorities ?? list) as { name: string }[]).map((p) => p.name)).toEqual(["Three", "One", "Two"]);
    const foreign = addPriority(db(), "ub", { name: "B", area: "job", weight: 3, rank: 1 })!;
    const bad = await (await mod.pr()).PATCH(req("/api/priorities", "PATCH", { order: [foreign.id, p1.id] }));
    expect(bad.status).toBe(404);
    expect(row("SELECT rank FROM priorities WHERE id=?", foreign.id)!.rank).toBe(1);
  });
});

describe("AC-6.5 todo done logs the estimate actual", () => {
  const todo = (id: string, est: number | null, source = "manual") =>
    db().prepare("INSERT INTO todos(id,user_id,title,estimate_min,area,source) VALUES(?,?,?,?,?,?)").run(id, "ua", "Lab report", est, "school", source);
  const sess = (id: string, todoId: string, min: number, status = "done") =>
    db().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source,category,todo_id) VALUES(?,?,?,?,?,?,'deterministic','task',?)`)
      .run(id, "ua", "Work", "2026-02-05T14:00:00Z", new Date(Date.parse("2026-02-05T14:00:00Z") + min * 60000).toISOString(), status, todoId);
  const done = async (id: string, body: Record<string, unknown> = {}) => (await mod.todo()).PATCH(req(`/api/todos/${id}`, "PATCH", { done: true, ...body }), idCtx(id));
  const logs = () => rows("SELECT todo_id, estimate_min, actual_min, kind FROM task_log WHERE user_id='ua'");
  it("AC-6.5 actual = minutes of the done linked sessions (planned/skipped ones excluded)", async () => {
    todo("t1", 120);
    sess("s1", "t1", 60);
    sess("s2", "t1", 45);
    sess("s3", "t1", 30, "planned");
    sess("s4", "t1", 25, "skipped");
    expect((await done("t1")).status).toBe(200);
    expect(logs()).toEqual([expect.objectContaining({ todo_id: "t1", kind: "school", estimate_min: 120, actual_min: 105 })]);
  });
  it("AC-6.5 actual_min in the body wins when given", async () => {
    todo("t1", 90);
    sess("s1", "t1", 60);
    expect((await done("t1", { actual_min: 150 })).status).toBe(200);
    expect(logs()).toEqual([expect.objectContaining({ estimate_min: 90, actual_min: 150 })]);
  });
  it("AC-6.5 no estimate, or no actual to go on, logs nothing; marking undone logs nothing", async () => {
    todo("t1", null);
    todo("t2", 60);
    await done("t1", { actual_min: 30 });
    await done("t2");
    expect(logs()).toHaveLength(0);
    todo("t3", 60);
    await (await mod.todo()).PATCH(req("/api/todos/t3", "PATCH", { done: false, actual_min: 30 }), idCtx("t3"));
    expect(logs()).toHaveLength(0);
  });
  it("AC-6.5 re-marking an already-done todo does not log twice; bad actual_min is 400", async () => {
    todo("t1", 60);
    await done("t1", { actual_min: 50 });
    await done("t1", { actual_min: 50 });
    expect(logs()).toHaveLength(1);
    todo("t4", 60);
    expect((await done("t4", { actual_min: -5 })).status).toBe(400);
    expect((await done("t4", { actual_min: "x" })).status).toBe(400);
  });
});
