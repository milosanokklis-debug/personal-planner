process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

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
const req = (method: string, path: string, body?: unknown) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const goalsRoute = () => import("@/app/api/goals/route");
const todosRoute = () => import("@/app/api/todos/route");
const todoIdRoute = () => import("@/app/api/todos/[id]/route");

type Row = Record<string, unknown>;
const userStreak = () => getDb().prepare("SELECT * FROM streaks WHERE user_id='u1' AND goal_id IS NULL").get() as Row;
const goalStreak = (id: string) => getDb().prepare("SELECT * FROM streaks WHERE user_id='u1' AND goal_id=?").get(id) as Row;

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
  const db = getDb();
  migrate(db);
  for (const t of ["todos", "streaks", "planned_sessions", "goals", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
});
afterEach(() => vi.useRealTimers());

async function createGoal() {
  const { POST } = await goalsRoute();
  const res = await POST(
    req("POST", "/api/goals", {
      kind: "gym",
      title: "Lift",
      duration_min: 60,
      priority: 2,
      frequency: "3x/week",
      deadline: "2026-12-31",
      preferred_times: { days: [0, 2, 4], windows: [{ from: "07:00", to: "09:00" }] },
      constraints: [{ type: "not_before", time: "07:00" }],
    }),
  );
  expect(res.status).toBe(201);
  const body = await res.json();
  const id = (body.id ?? body.goal?.id) as string;
  return { id, row: getDb().prepare("SELECT * FROM goals WHERE id=?").get(id) as Row };
}

/** Create a to-do for the goal, then check it off with the clock at `at`. */
async function checkOn(goalId: string, at: string, title: string, sessionId: string | null = null) {
  vi.setSystemTime(new Date(at));
  const { POST } = await todosRoute();
  const { PATCH } = await todoIdRoute();
  const created = await POST(req("POST", "/api/todos", { title, goal_id: goalId, session_id: sessionId }));
  expect(created.status).toBeLessThan(300);
  const cb = await created.json();
  const id = (cb.id ?? cb.todo?.id) as string;
  const res = await PATCH(req("PATCH", `/api/todos/${id}`, { done: true }), ctx(id));
  expect(res.status).toBe(200);
  return id;
}

describe("goals to streaks end to end", () => {
  it("AC-6.1 goal rows match the documented shape (JSON text columns)", async () => {
    const { row } = await createGoal();
    expect(row).toMatchObject({ user_id: "u1", kind: "gym", title: "Lift", duration_min: 60, priority: 2, active: 1, frequency: "3x/week", deadline: "2026-12-31" });
    expect(JSON.parse(row.preferred_times as string)).toEqual({ days: [0, 2, 4], windows: [{ from: "07:00", to: "09:00" }] });
    expect(JSON.parse(row.constraints as string)).toEqual([{ type: "not_before", time: "07:00" }]);
  });

  it("AC-6.1 three consecutive ET days across the 2026-03-08 spring-forward give current 3, best 3, no freeze", async () => {
    vi.useFakeTimers();
    const { id } = await createGoal();
    getDb()
      .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end") VALUES('s1','u1','Gym','2026-03-07T13:00:00Z','2026-03-07T14:00:00Z')`)
      .run();
    // 23:30 ET Mar 7 (EST) is already Mar 8 in UTC; 23:30 ET Mar 8 (EDT) is Mar 9 in UTC.
    await checkOn(id, "2026-03-08T04:30:00Z", "d1", "s1");
    expect(userStreak()).toMatchObject({ current: 1, best: 1, last_day: "2026-03-07" });
    await checkOn(id, "2026-03-09T03:30:00Z", "d2");
    expect(userStreak()).toMatchObject({ current: 2, best: 2, last_day: "2026-03-08" });
    await checkOn(id, "2026-03-09T14:00:00Z", "d3");
    expect(userStreak()).toMatchObject({ current: 3, best: 3, last_day: "2026-03-09", freeze_used_week: null });
    expect(goalStreak(id)).toMatchObject({ current: 3, best: 3, last_day: "2026-03-09" });
  });

  it("AC-6.1 a single missed day across the 2026-11-01 fall-back is frozen, and unchecking lowers current", async () => {
    vi.useFakeTimers();
    const { id } = await createGoal();
    await checkOn(id, "2026-11-01T03:30:00Z", "a"); // Oct 31 23:30 EDT
    await checkOn(id, "2026-11-02T04:30:00Z", "b"); // Nov 1 23:30 EST
    // Nov 2 (Monday) missed; Nov 3 done.
    const c = await checkOn(id, "2026-11-03T15:00:00Z", "c");
    expect(userStreak()).toMatchObject({ current: 3, best: 3, last_day: "2026-11-03", freeze_used_week: "2026-11-02" });
    expect(goalStreak(id)).toMatchObject({ current: 3, best: 3, freeze_used_week: "2026-11-02" });

    const { PATCH } = await todoIdRoute();
    const res = await PATCH(req("PATCH", `/api/todos/${c}`, { done: false }), ctx(c));
    expect(res.status).toBe(200);
    expect(userStreak().current as number).toBeLessThan(3);
    expect(goalStreak(id).current as number).toBeLessThan(3);
    expect(userStreak().best).toBe(3);
  });
});
