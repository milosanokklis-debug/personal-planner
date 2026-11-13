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

const req = (method: string, path: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const listRoute = () => import("@/app/api/todos/route");
const idRoute = () => import("@/app/api/todos/[id]/route");
const lib = () => import("@/lib/todos");

type Row = Record<string, unknown>;
const todo = (id: string) => getDb().prepare("SELECT * FROM todos WHERE id=?").get(id) as Row | undefined;
const todoCount = () => (getDb().prepare("SELECT COUNT(*) c FROM todos").get() as { c: number }).c;

// Fixed clock: 2026-11-12 10:00 ET.
const NOW = new Date("2026-11-12T15:00:00Z");
const TODAY = "2026-11-12";
const YEST_ISO = "2026-11-11T15:00:00Z";

function addGoal(id: string, userId = "u1", active = 1) {
  getDb().prepare("INSERT INTO goals(id,user_id,kind,title,active) VALUES(?,?,?,?,?)").run(id, userId, "gym", id, active);
}
function addSession(id: string, start: string, end: string, userId = "u1", title = id) {
  getDb()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end") VALUES(?,?,?,?,?)`)
    .run(id, userId, title, start, end);
}
function addTodo(id: string, o: Partial<Row> = {}) {
  const r = { user_id: "u1", title: id, session_id: null, goal_id: null, done_at: null, due: null, carried_from: null, ...o };
  getDb()
    .prepare("INSERT INTO todos(id,user_id,session_id,goal_id,title,done_at,due,carried_from) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, r.user_id, r.session_id, r.goal_id, r.title, r.done_at, r.due, r.carried_from);
}

beforeEach(() => {
  h.user = u1;
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM todos").run();
  db.prepare("DELETE FROM streaks").run();
  db.prepare("DELETE FROM planned_sessions").run();
  db.prepare("DELETE FROM goals").run();
  db.prepare("DELETE FROM users").run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
});

describe("getTodayView", () => {
  it("AC-3.1 groups by today's sessions ordered by start, loose by due date, isolates users", async () => {
    const { getTodayView } = await lib();
    // later session inserted first to prove ordering by start
    addSession("s-late", "2026-11-12T20:00:00Z", "2026-11-12T21:00:00Z");
    addSession("s-early", "2026-11-12T13:00:00Z", "2026-11-12T14:00:00Z");
    addSession("s-yest", "2026-11-11T15:00:00Z", "2026-11-11T16:00:00Z");
    addSession("s-other", "2026-11-12T14:00:00Z", "2026-11-12T15:00:00Z", "u2");
    addTodo("t-late", { session_id: "s-late" });
    addTodo("t-early", { session_id: "s-early" });
    addTodo("t-loose", { due: TODAY });
    addTodo("t-nodue");
    addTodo("t-other", { user_id: "u2", due: TODAY });

    const view = getTodayView(getDb(), "u1", NOW);
    expect(view.today).toBe(TODAY);
    const sessionGroups = view.groups.filter((g) => g.session);
    expect(sessionGroups.map((g) => g.session!.id)).toEqual(["s-early", "s-late"]);
    expect(sessionGroups[0].todos.map((t) => t.id)).toEqual(["t-early"]);
    expect(sessionGroups[1].todos.map((t) => t.id)).toEqual(["t-late"]);
    const due = view.groups.find((g) => g.key === `due-${TODAY}`);
    expect(due?.session).toBeNull();
    expect(due?.todos.map((t) => t.id)).toEqual(["t-loose"]);
    expect(view.groups.find((g) => g.key === "no-due")?.todos.map((t) => t.id)).toEqual(["t-nodue"]);
    const all = view.groups.flatMap((g) => g.todos.map((t) => t.id));
    expect(all).not.toContain("t-other");
    expect(view.groups.map((g) => g.session?.id)).not.toContain("s-other");
    expect(view.groups.map((g) => g.session?.id)).not.toContain("s-yest");
  });

  it("AC-3.1 today is the ET day: 22:00 ET on 11-12 (03:00Z 11-13) is still 2026-11-12", async () => {
    const { getTodayView } = await lib();
    const late = new Date("2026-11-13T03:00:00Z");
    expect(getTodayView(getDb(), "u1", late).today).toBe("2026-11-12");
  });

  it("AC-3.1 session ET-day boundaries: 20:00 ET today is in, 23:00 ET yesterday is out", async () => {
    const { getTodayView } = await lib();
    const late = new Date("2026-11-13T03:00:00Z");
    addSession("s-in", "2026-11-13T01:00:00Z", "2026-11-13T02:00:00Z");
    addSession("s-out", "2026-11-12T04:00:00Z", "2026-11-12T05:00:00Z");
    const ids = getTodayView(getDb(), "u1", late).groups.map((g) => g.session?.id);
    expect(ids).toContain("s-in");
    expect(ids).not.toContain("s-out");
  });

  it("AC-3.1 due groups exclude the old original and keep tomorrow in its own group", async () => {
    const { getTodayView } = await lib();
    addTodo("t-done", { due: TODAY, done_at: "2026-11-12T14:00:00Z" });
    addTodo("t-tmrw", { due: "2026-11-13" });
    addTodo("t-ok", { due: TODAY });
    addTodo("old", { due: "2026-11-11" });
    const view = getTodayView(getDb(), "u1", NOW);
    expect(view.groups.find((g) => g.key === `due-${TODAY}`)?.todos.filter((t) => !t.carried_from).map((t) => t.id)).toEqual(["t-ok"]);
    expect(view.groups.find((g) => g.key === "due-2026-11-13")?.todos.map((t) => t.id)).toEqual(["t-tmrw"]);
    expect(view.groups.flatMap((g) => g.todos.map((t) => t.id))).not.toContain("old");
  });

  it("AC-3.4 carried copy appears in today's due group", async () => {
    const { getTodayView } = await lib();
    addTodo("old", { due: "2026-11-11" });
    const view = getTodayView(getDb(), "u1", NOW);
    const g = view.groups.find((x) => x.key === `due-${TODAY}`);
    expect(g?.title).toBe("Due Nov 12");
    expect(g?.session).toBeNull();
    expect(g?.todos.map((t) => t.carried_from)).toEqual(["old"]);
  });

  it("AC-3.4 unfinished to-do on yesterday's session with null due is carried", async () => {
    const { carryOver } = await lib();
    addSession("s-y", YEST_ISO, "2026-11-11T16:00:00Z");
    addTodo("on-sess", { session_id: "s-y" });
    carryOver(getDb(), "u1", TODAY);
    const rows = getDb().prepare("SELECT * FROM todos WHERE carried_from='on-sess'").all() as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0].session_id).toBeNull();
    expect(rows[0].due).toBe(TODAY);
  });

  it("AC-3.4 chain: original with a copy is skipped; unfinished copy from yesterday is carried once", async () => {
    const { carryOver } = await lib();
    addTodo("orig", { due: "2026-11-10" });
    addTodo("c1", { due: "2026-11-11", carried_from: "orig" });
    carryOver(getDb(), "u1", TODAY);
    carryOver(getDb(), "u1", TODAY);
    expect(getDb().prepare("SELECT id FROM todos WHERE carried_from='orig'").all()).toHaveLength(1);
    expect(getDb().prepare("SELECT id FROM todos WHERE carried_from='c1'").all()).toHaveLength(1);
    expect(todoCount()).toBe(3);
  });

  it("AC-3.4 carries an unfinished past to-do once, even when the view loads twice", async () => {
    const { getTodayView } = await lib();
    addTodo("old", { due: "2026-11-11" });
    getTodayView(getDb(), "u1", NOW);
    getTodayView(getDb(), "u1", NOW);
    const copies = getDb().prepare("SELECT * FROM todos WHERE carried_from='old'").all() as Row[];
    expect(copies).toHaveLength(1);
    expect(copies[0].due).toBe(TODAY);
    expect(copies[0].session_id).toBeNull();
    expect(copies[0].user_id).toBe("u1");
    expect(todo("old")).toBeTruthy();
    const view = getTodayView(getDb(), "u1", NOW);
    const carried = view.groups.flatMap((g) => g.todos).filter((t) => t.carried_from === "old");
    expect(carried).toHaveLength(1);
  });

  it("AC-3.4 does not carry done items, inactive-goal items or another user's items", async () => {
    const { carryOver } = await lib();
    addGoal("g-off", "u1", 0);
    addGoal("g-on", "u1", 1);
    addTodo("done", { due: "2026-11-11", done_at: YEST_ISO });
    addTodo("inactive", { due: "2026-11-11", goal_id: "g-off" });
    addTodo("active", { due: "2026-11-11", goal_id: "g-on" });
    addTodo("other", { user_id: "u2", due: "2026-11-11" });
    carryOver(getDb(), "u1", TODAY);
    const carried = (getDb().prepare("SELECT carried_from f FROM todos WHERE carried_from IS NOT NULL").all() as { f: string }[]).map(
      (r) => r.f,
    );
    expect(carried).toEqual(["active"]);
  });
});

describe("PATCH /api/todos/:id", () => {
  it("AC-3.2 done true sets done_at and returns the streak; done false clears it and lowers the streak", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T15:00:00Z"));
    try {
    const { PATCH } = await idRoute();
    const nowDay = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const yIso = new Date(Date.parse(`${nowDay}T12:00:00Z`) - 86400000).toISOString();
    addGoal("g1");
    addTodo("prev", { done_at: yIso, goal_id: "g1" });
    addTodo("t1", { goal_id: "g1" });

    const res = await PATCH(req("PATCH", "/api/todos/t1", { done: true }), ctx("t1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const doneAt = todo("t1")!.done_at as string;
    expect(doneAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    expect(body.streak.current).toBe(2);
    const row = getDb().prepare("SELECT * FROM streaks WHERE user_id='u1' AND goal_id IS NULL").get() as Row;
    expect(row.current).toBe(2);

    const res2 = await PATCH(req("PATCH", "/api/todos/t1", { done: false }), ctx("t1"));
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(todo("t1")!.done_at).toBeNull();
    expect(body2.streak.current).toBe(1);
    const userRow = getDb().prepare("SELECT * FROM streaks WHERE user_id='u1' AND goal_id IS NULL").get() as Row;
    const goalRow = getDb().prepare("SELECT * FROM streaks WHERE user_id='u1' AND goal_id='g1'").get() as Row;
    expect(userRow.current).toBe(1);
    expect(goalRow.current).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AC-3.2 returns 404 for another user's to-do and leaves it untouched", async () => {
    const { PATCH } = await idRoute();
    addTodo("theirs", { user_id: "u2" });
    const res = await PATCH(req("PATCH", "/api/todos/theirs", { done: true }), ctx("theirs"));
    expect(res.status).toBe(404);
    expect(todo("theirs")!.done_at).toBeNull();
  });

  it("AC-3.2 rejects a non-boolean done with 400", async () => {
    const { PATCH } = await idRoute();
    addTodo("t1");
    const res = await PATCH(req("PATCH", "/api/todos/t1", { done: "yes" }), ctx("t1"));
    expect(res.status).toBe(400);
    expect(todo("t1")!.done_at).toBeNull();
  });
});

describe("POST /api/todos", () => {
  it("AC-3.3 creates a to-do for the user with optional goal, session and priority", async () => {
    const { POST } = await listRoute();
    addGoal("g1");
    addSession("s1", "2026-11-12T13:00:00Z", "2026-11-12T14:00:00Z");
    const res = await POST(req("POST", "/api/todos", { title: "Stretch", goal_id: "g1", session_id: "s1", priority: 2 }));
    expect(res.status).toBe(201);
    const body = await res.json();
    const r = todo(body.id)!;
    expect(r.user_id).toBe("u1");
    expect(r.title).toBe("Stretch");
    expect(r.goal_id).toBe("g1");
    expect(r.session_id).toBe("s1");
    expect(r.priority).toBe(2);
  });

  it("AC-3.3 creates a bare to-do from only a title", async () => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", { title: "x" }));
    expect(res.status).toBe(201);
    expect(todoCount()).toBe(1);
  });

  const bad: [string, Record<string, unknown>][] = [
    ["empty title", { title: "" }],
    ["201-char title", { title: "a".repeat(201) }],
    ["missing title", {}],
    ["priority 4", { title: "t", priority: 4 }],
    ["priority -1", { title: "t", priority: -1 }],
    ["non-integer priority", { title: "t", priority: 1.5 }],
  ];
  it.each(bad)("AC-3.3 rejects %s with 400 and creates nothing", async (_n, body) => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", body));
    expect(res.status).toBe(400);
    expect(todoCount()).toBe(0);
  });

  it("AC-3.3 ignores a spoofed user_id and uses the session user", async () => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", { title: "t", user_id: "u2" }));
    expect(res.status).toBe(201);
    expect(todo((await res.json()).id)!.user_id).toBe("u1");
  });

  it("AC-3.3 accepts a 200-char title", async () => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", { title: "a".repeat(200) }));
    expect(res.status).toBe(201);
  });

  it("AC-3.3 foreign goal_id gives 400 or 404 and creates nothing", async () => {
    const { POST } = await listRoute();
    addGoal("g-other", "u2");
    const res = await POST(req("POST", "/api/todos", { title: "t", goal_id: "g-other" }));
    expect([400, 404]).toContain(res.status);
    expect(todoCount()).toBe(0);
  });

  it("AC-3.3 foreign session_id gives 400 or 404 and creates nothing", async () => {
    const { POST } = await listRoute();
    addSession("s-other", "2026-11-12T13:00:00Z", "2026-11-12T14:00:00Z", "u2");
    const res = await POST(req("POST", "/api/todos", { title: "t", session_id: "s-other" }));
    expect([400, 404]).toContain(res.status);
    expect(todoCount()).toBe(0);
  });
});

describe("auth and field rules", () => {
  it("AC-3.5 unauthenticated gives 401 on POST and PATCH", async () => {
    h.user = null;
    const { POST } = await listRoute();
    const { PATCH } = await idRoute();
    expect((await POST(req("POST", "/api/todos", { title: "t" }))).status).toBe(401);
    expect((await PATCH(req("PATCH", "/api/todos/x", { done: true }), ctx("x"))).status).toBe(401);
  });

  it("AC-3.5 wrong or missing Origin gives 403 and changes nothing", async () => {
    const { POST } = await listRoute();
    const { PATCH } = await idRoute();
    addTodo("t1");
    expect((await POST(req("POST", "/api/todos", { title: "t" }, "https://evil.test"))).status).toBe(403);
    expect((await POST(req("POST", "/api/todos", { title: "t" }, null))).status).toBe(403);
    expect((await PATCH(req("PATCH", "/api/todos/t1", { done: true }, "https://evil.test"), ctx("t1"))).status).toBe(403);
    expect(todoCount()).toBe(1);
    expect(todo("t1")!.done_at).toBeNull();
  });

  it("AC-3.5 unauthenticated with a wrong Origin gives 403, not 401", async () => {
    h.user = null;
    const { POST } = await listRoute();
    const { PATCH } = await idRoute();
    expect((await POST(req("POST", "/api/todos", { title: "t" }, "https://evil.test"))).status).toBe(403);
    expect((await PATCH(req("PATCH", "/api/todos/x", { done: true }, "https://evil.test"), ctx("x"))).status).toBe(403);
  });

  it.each(["javascript:alert(1)", "ftp://x.test/a", "data:text/html,hi", "//x.test", "not a url"])(
    "AC-3.5 rejects link_url %j with 400",
    async (link_url) => {
      const { POST } = await listRoute();
      const res = await POST(req("POST", "/api/todos", { title: "t", link_url }));
      expect(res.status).toBe(400);
      expect(todoCount()).toBe(0);
    },
  );

  it.each(["http:example.com", "https:/x.test"])("AC-3.5 rejects malformed-scheme link_url %j with 400 {error}", async (link_url) => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", { title: "t", link_url }));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect(todoCount()).toBe(0);
  });

  it.each(["http://x.test/a", "https://x.test/a"])("AC-3.5 accepts link_url %j", async (link_url) => {
    const { POST } = await listRoute();
    const res = await POST(req("POST", "/api/todos", { title: "t", link_url }));
    expect(res.status).toBe(201);
    expect(todo((await res.json()).id)!.link_url).toBe(link_url);
  });

  it("AC-3.5 explainer over 500 chars gives 400; 500 is accepted", async () => {
    const { POST } = await listRoute();
    const over = await POST(req("POST", "/api/todos", { title: "t", explainer: "a".repeat(501) }));
    expect(over.status).toBe(400);
    expect(todoCount()).toBe(0);
    const ok = await POST(req("POST", "/api/todos", { title: "t", explainer: "a".repeat(500) }));
    expect(ok.status).toBe(201);
  });
});
