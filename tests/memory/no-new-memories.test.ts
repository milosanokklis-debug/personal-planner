process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { listContextMemories, proposeMemories, recordSessionDecision } from "@/lib/memory";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { createQuestion } from "@/lib/triage/questions";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const db = () => getDb();
const count = () => (db().prepare("SELECT COUNT(*) AS n FROM memories WHERE user_id='ua'").get() as { n: number }).n;
const mk = (id: string) =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,'planned',0,'agent')`)
    .run(id, "ua", "Gym", "2030-03-02T14:00:00.000Z", "2030-03-02T15:00:00.000Z");
const sessionRow = (id: string) =>
  db().prepare('SELECT status, locked, "start" FROM planned_sessions WHERE id = ?').get(id) as { status: string; locked: number; start: string };

beforeEach(() => {
  h.user = { id: "ua", email: "ua@x.test", name: "A", picture: null };
  migrate(db());
  for (const t of ["memories", "questions", "planned_sessions", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  db().prepare("INSERT INTO users(id,google_sub,email) VALUES('ua','s','ua@x.test')").run();
});

describe("no new memories", () => {
  it("AC-1.1 accept/reject/move change the session and add no memory", () => {
    mk("a"); mk("r"); mk("m");
    expect(recordSessionDecision(db(), "ua", "a", "accept")).toEqual({ ok: true });
    expect(recordSessionDecision(db(), "ua", "r", "reject")).toEqual({ ok: true });
    expect(recordSessionDecision(db(), "ua", "m", "move", { start: "2030-03-03T15:00:00.000Z", end: "2030-03-03T16:00:00.000Z" })).toEqual({ ok: true });
    expect(sessionRow("a").locked).toBe(1);
    expect(sessionRow("r").status).toBe("skipped");
    expect(sessionRow("m").status).toBe("moved");
    expect(count()).toBe(0);
  });

  it("AC-1.2 proposeMemories returns ok and adds no row", () => {
    const r = proposeMemories(db(), "ua", [{ kind: "preference", content: "Likes mornings" }, { kind: "boundary", content: "No Sundays" }]);
    expect(r).toEqual({ ok: true });
    expect(count()).toBe(0);
  });

  it("AC-1.3 a free-text answer adds no memory", () => {
    const q = createQuestion(db(), "ua", { kind: "other", refType: "other", refId: "x", prompt: "Q?" })!;
    const done = applyQuestionAnswer(db(), "ua", q, q.id, "optional", "I prefer short meetings");
    expect(done).toBeTruthy();
    expect(count()).toBe(0);
  });

  it("AC-1.4 POST sessions creates the session and no memory", async () => {
    const { POST } = await import("@/app/api/planner/sessions/route");
    const iso = (hrs: number) => new Date(Date.now() + hrs * 3600_000).toISOString();
    const res = await POST(new Request(`${ORIGIN}/api/planner/sessions`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ title: "Run", start: iso(2), end: iso(3) }),
    }));
    expect(res.status).toBe(201);
    const n = (db().prepare("SELECT COUNT(*) AS n FROM planned_sessions WHERE user_id='ua'").get() as { n: number }).n;
    expect(n).toBe(1);
    expect(count()).toBe(0);
  });

  it("AC-1.5 existing memories remain and active ones are listed", () => {
    const ins = db().prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES(?,?,?,?,?,?)");
    ins.run("m1", "ua", "preference", "old active", "user", "active");
    ins.run("m2", "ua", "decision", "old rejected", "agent", "rejected");
    expect(count()).toBe(2);
    expect(listContextMemories(db(), "ua").map((m) => m.content)).toEqual(["old active"]);
  });

  it("AC-1.6 the memories API route files are gone", () => {
    const base = join(process.cwd(), "src/app/api/planner/memories");
    expect(existsSync(join(base, "route.ts"))).toBe(false);
    expect(existsSync(join(base, "[id]", "route.ts"))).toBe(false);
  });
});
