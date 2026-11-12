process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
const runForUser = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
}));
vi.mock("@/lib/scheduler/run", () => ({ runForUser: (...a: unknown[]) => runForUser(...a) }));

const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const post = (origin?: string) =>
  new Request("https://planner.example.com/api/runs", { method: "POST", headers: origin ? { origin } : {} });
const get = () => new Request("https://planner.example.com/api/runs");

beforeEach(() => {
  h.user = me;
  runForUser.mockReset().mockResolvedValue("run-123");
  const db = getDb(); migrate(db);
  db.prepare("DELETE FROM agent_runs").run();
  db.prepare("DELETE FROM users").run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
});

describe("POST /api/runs (AC-8.1)", () => {
  it("AC-8.1 signed in with same origin runs manual and returns 202 {runId}", async () => {
    const { POST } = await import("@/app/api/runs/route");
    const res = await POST(post("https://planner.example.com"));
    expect(runForUser).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), "manual");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ runId: "run-123" });
  });
  it("AC-8.1 no session returns 401", async () => {
    h.user = null;
    const { POST } = await import("@/app/api/runs/route");
    const res = await POST(post("https://planner.example.com"));
    expect(res.status).toBe(401);
    expect(runForUser).not.toHaveBeenCalled();
  });
  it("AC-8.1 foreign Origin returns 403 and does not run", async () => {
    const { POST } = await import("@/app/api/runs/route");
    const res = await POST(post("https://evil.example.com"));
    expect(res.status).toBe(403);
    expect(runForUser).not.toHaveBeenCalled();
  });
  it("AC-8.1 missing Origin returns 403 and does not run", async () => {
    const { POST } = await import("@/app/api/runs/route");
    const res = await POST(post());
    expect(res.status).toBe(403);
    expect(runForUser).not.toHaveBeenCalled();
  });
  it.each(["https://planner.example.com.evil.com", "http://planner.example.com"])(
    "AC-8.1 lookalike Origin %s returns 403 and does not run",
    async (origin) => {
      const { POST } = await import("@/app/api/runs/route");
      const res = await POST(post(origin));
      expect(res.status).toBe(403);
      expect(runForUser).not.toHaveBeenCalled();
    },
  );
});

describe("GET /api/runs (AC-8.2)", () => {
  it("AC-8.2 returns only own runs, max 20, newest first", async () => {
    const db = getDb();
    const ins = db.prepare(
      `INSERT INTO agent_runs(id,user_id,kind,"trigger",status,started_at) VALUES(?,?,'scheduled','cron','ok',?)`,
    );
    const order = Array.from({ length: 25 }, (_, i) => (i * 7) % 25);
    for (const i of order) ins.run(`a${i}`, "u1", new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString());
    for (let i = 0; i < 3; i++) ins.run(`b${i}`, "u2", new Date(Date.UTC(2026, 5, 1, 0, i)).toISOString());
    const { GET } = await import("@/app/api/runs/route");
    const res = await GET(get());
    expect(res.status).toBe(200);
    const body = await res.json();
    const runs: { id: string }[] = Array.isArray(body) ? body : body.runs;
    expect(runs).toHaveLength(20);
    expect(runs.map((r) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => `a${24 - i}`));
  });
  it("AC-8.2 no session returns 401", async () => {
    h.user = null;
    const { GET } = await import("@/app/api/runs/route");
    const res = await GET(get());
    expect(res.status).toBe(401);
  });
});
