// Routes pinned: GET /api/wizard (state), PUT /api/wizard/[step] (essentials|meals-sleep|tasks|obligations|goals),
// POST /api/wizard/complete, POST /api/wizard/restart. Mutations need a same-origin Origin header like /api/runs.
// GET body: { currentStep, status, stepsDone, calendars:[{id,name,series:[{key,kind:"series"|"title",title,count,essential:boolean|null}]}],
//             data:{essentials:{rules,events},mealsSleep:{sleep,routines},tasks:{blocks},obligations:{events},goals:{goals,freeFloorMin}}, prefill:{sleep,routines,goals,freeFloorMin} }
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireUser: async () => { if (!h.user) throw new Error("NEXT_REDIRECT"); return h.user; },
}));

const mk = (id: string) => ({ id, email: `${id}@x.test`, name: id, picture: null });
const ORIGIN = "https://planner.example.com";
const req = (path: string, method: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { ...(origin ? { origin } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const state = async () => { const { GET } = await import("@/app/api/wizard/route"); return (await GET(req("/api/wizard", "GET", undefined, null))).json(); };
const put = async (step: string, body: unknown, origin: string | null = ORIGIN) => {
  const { PUT } = await import("@/app/api/wizard/[step]/route");
  return PUT(req(`/api/wizard/${step}`, "PUT", body, origin), { params: Promise.resolve({ step }) });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T15:00:00Z")); // Wednesday
  h.user = mk("u1");
  const db = getDb(); migrate(db);
  for (const t of ["events", "calendars", "linked_accounts", "goals", "user_profile", "wizard_progress", "essential_rules", "task_blocks"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("DELETE FROM users").run();
  for (const id of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
});
afterEach(() => vi.useRealTimers());

const TASKS = { blocks: [{ kind: "homework", label: "HW", days: [1, 3], startMin: 600, endMin: 720, sources: [{ type: "canvas", linked_account_id: "acc1" }] }] };

describe("GET /api/wizard (AC-2.1)", () => {
  it("AC-2.1 401 without a session", async () => {
    h.user = null;
    const { GET } = await import("@/app/api/wizard/route");
    expect((await GET(req("/api/wizard", "GET", undefined, null))).status).toBe(401);
  });

  it("AC-2.1 fresh user: step 1, in_progress", async () => {
    expect(await state()).toMatchObject({ currentStep: 1, status: "in_progress", stepsDone: [] });
  });

  it("AC-2.1 lists linked calendars with current-week events grouped by series", async () => {
    const db = getDb();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES('a1','u1','google','a1','a@x.test')").run();
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES('c1','u1','a1','c1','Main')").run();
    const ins = db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?,?)`);
    ins.run("e1", "u1", "google", "e1", "c1", "Standup", "2026-11-11T14:00:00Z", "2026-11-11T14:15:00Z", JSON.stringify({ recurringEventId: "rec-1" }));
    ins.run("e2", "u1", "google", "e2", "c1", "Standup", "2026-11-12T14:00:00Z", "2026-11-12T14:15:00Z", JSON.stringify({ recurringEventId: "rec-1" }));
    ins.run("e3", "u1", "google", "e3", "c1", "Dentist", "2026-11-12T16:00:00Z", "2026-11-12T17:00:00Z", "{}");
    ins.run("e4", "u1", "google", "e4", "c1", "Next month", "2026-12-20T16:00:00Z", "2026-12-20T17:00:00Z", "{}");
    const body = await state();
    expect(body.calendars).toHaveLength(1);
    const series = body.calendars[0].series as { key: string; title: string; count: number; kind: string }[];
    expect(series.find((s) => s.key === "rec-1")).toMatchObject({ title: "Standup", count: 2, kind: "series" });
    expect(series.find((s) => s.title === "Dentist")).toMatchObject({ count: 1, kind: "title" });
    expect(series.some((s) => s.title === "Next month")).toBe(false);
  });

  it("AC-2.1 another user's calendars and series are absent", async () => {
    const db = getDb();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES('a2','u2','google','a2','b@x.test')").run();
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES('c2','u2','a2','c2','Theirs')").run();
    db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",raw) VALUES('x1','u2','google','x1','c2','Secret',?,?,'{}')`).run("2026-11-12T16:00:00Z", "2026-11-12T17:00:00Z");
    expect((await state()).calendars).toEqual([]);
    h.user = mk("u2");
    expect((await state()).calendars.map((c: { id: string }) => c.id)).toEqual(["c2"]);
  });

  it("AC-2.1 prefills from stored routines, goals and freeFloorMin", async () => {
    const { setProfile } = await import("@/lib/memory/profile");
    const db = getDb();
    setProfile(db, "u1", { sleep: { start: "23:15", end: "07:15", minHours: 7 }, routines: { dinner: { start: "18:00", end: "20:00", minMin: 30 } }, freeFloorMin: 45 });
    db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('g1','u1','personal','Learn Rust')").run();
    const body = await state();
    expect(body.prefill.sleep).toMatchObject({ start: "23:15" });
    expect(body.prefill.routines.dinner).toMatchObject({ start: "18:00" });
    expect(body.prefill.freeFloorMin).toBe(45);
    expect(body.prefill.goals).toEqual([expect.objectContaining({ title: "Learn Rust" })]);
  });
});

describe("PUT /api/wizard/[step] (AC-2.1)", () => {
  it("AC-2.1 each step saves and GET returns it; resumes at the saved step", async () => {
    expect((await put("essentials", { rules: [{ kind: "title", value: "standup", essential: true }], events: [] })).status).toBe(200);
    expect(await state()).toMatchObject({ currentStep: 2, stepsDone: [1] });
    expect((await put("meals-sleep", { sleep: { start: "23:00", end: "07:00", minHours: 7 }, routines: { lunch: { start: "12:00", end: "13:00", minMin: 30 } } })).status).toBe(200);
    expect((await put("tasks", TASKS)).status).toBe(200);
    let s = await state();
    expect(s).toMatchObject({ currentStep: 4, status: "in_progress", stepsDone: [1, 2, 3] });
    expect(s.data.essentials.rules[0]).toMatchObject({ value: "standup" });
    expect(s.data.mealsSleep.routines.lunch).toMatchObject({ start: "12:00" });
    expect(s.data.tasks.blocks[0]).toMatchObject({ label: "HW", days: [1, 3], maxBlockMin: 90 });
    expect((await put("obligations", { events: [{ title: "Shift", start: "2026-11-12T13:00:00Z", end: "2026-11-12T17:00:00Z" }] })).status).toBe(200);
    expect((await put("goals", { goals: [{ title: "Piano", kind: "personal", durationMin: 30, frequency: "weekly" }], freeFloorMin: 60 })).status).toBe(200);
    s = await state();
    expect(s.stepsDone).toEqual([1, 2, 3, 4, 5]);
    expect(s.data.obligations.events[0]).toMatchObject({ title: "Shift" });
    expect(s.data.goals.goals[0]).toMatchObject({ title: "Piano" });
  });

  it("AC-2.1 another user's data is isolated", async () => {
    await put("tasks", TASKS);
    h.user = mk("u2");
    const s = await state();
    expect(s).toMatchObject({ currentStep: 1, stepsDone: [] });
    expect(s.data.tasks.blocks).toEqual([]);
  });

  it.each([
    ["meals-sleep", { sleep: { start: "25:00", end: "07:00", minHours: 7 } }],
    ["tasks", { blocks: [{ kind: "homework", label: "x", days: [9], startMin: 600, endMin: 700, sources: [] }] }],
    ["tasks", { blocks: "nope" }],
    ["goals", { goals: [{ title: "", kind: "personal" }] }],
    ["essentials", { rules: [{ kind: "bogus", value: "x", essential: true }], events: [] }],
    ["obligations", { events: [{ title: "x", start: "not-a-date", end: "2026-11-12T17:00:00Z" }] }],
  ])("AC-2.1 invalid %s payload returns 400 and saves nothing", async (step, body) => {
    expect((await put(step, body)).status).toBe(400);
    expect((await state()).stepsDone).toEqual([]);
  });

  it("AC-2.1 malformed JSON returns 400", async () => {
    const { PUT } = await import("@/app/api/wizard/[step]/route");
    const r = new Request(`${ORIGIN}/api/wizard/tasks`, { method: "PUT", headers: { origin: ORIGIN }, body: "{oops" });
    expect((await PUT(r, { params: Promise.resolve({ step: "tasks" }) })).status).toBe(400);
  });

  it("AC-2.1 401 without a session and 403 for a foreign origin", async () => {
    expect((await put("tasks", TASKS, "https://evil.example.com")).status).toBe(403);
    h.user = null;
    expect((await put("tasks", TASKS)).status).toBe(401);
  });
});

describe("POST complete / restart (AC-2.1)", () => {
  it("AC-2.1 complete marks the wizard completed", async () => {
    await put("tasks", TASKS);
    const { POST } = await import("@/app/api/wizard/complete/route");
    expect((await POST(req("/api/wizard/complete", "POST"))).status).toBe(200);
    expect((await state()).status).toBe("completed");
  });

  it("AC-2.1 restart keeps data, sets in_progress and step 1", async () => {
    await put("tasks", TASKS);
    const { POST: complete } = await import("@/app/api/wizard/complete/route");
    await complete(req("/api/wizard/complete", "POST"));
    const { POST } = await import("@/app/api/wizard/restart/route");
    expect((await POST(req("/api/wizard/restart", "POST"))).status).toBe(200);
    const s = await state();
    expect(s).toMatchObject({ status: "in_progress", currentStep: 1, stepsDone: [3] });
    expect(s.data.tasks.blocks[0]).toMatchObject({ label: "HW" });
  });

  it("AC-2.1 complete and restart reject a foreign origin", async () => {
    const { POST } = await import("@/app/api/wizard/complete/route");
    expect((await POST(req("/api/wizard/complete", "POST", undefined, "https://evil.example.com"))).status).toBe(403);
    await put("tasks", TASKS);
    await POST(req("/api/wizard/complete", "POST"));
    const { POST: restart } = await import("@/app/api/wizard/restart/route");
    expect((await restart(req("/api/wizard/restart", "POST", undefined, "https://evil.example.com"))).status).toBe(403);
    expect((await state()).status).toBe("completed");
  });
});
