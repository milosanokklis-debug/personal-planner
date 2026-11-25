import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsest-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const NOW = "2026-11-23T14:00:00.000Z"; // Monday 09:00 New York
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
let hubTasks: unknown[] = [];
let hubDone: unknown[] = [];
let doneFails = false;

const block = (id: string, ref: string, start: string, end: string) =>
  db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end") VALUES(?,?,'task',?,'T',?,?)`).run(id, U, ref, start, end);
const mins = (b: { start: string; end: string }) => (Date.parse(b.end) - Date.parse(b.start)) / 60_000;

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, HUB);
  const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  for (const t of ["ops_task_estimates", "ops_blocks", "user_settings", "users"]) if (have.has(t)) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES('s1',?,'America/New_York','{}')").run(U);
  hubTasks = [];
  hubDone = [];
  doneFails = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.host === "hub.test" && url.pathname === "/v1/tasks") {
      const st = url.searchParams.get("status");
      if (st === "done" && doneFails) return new Response(JSON.stringify({ error: "internal", detail: "" }), { status: 500, headers: { "content-type": "application/json" } });
      return ok(st === "open" ? hubTasks : st === "done" ? hubDone : []);
    }
    if (url.host === "hub.test" && url.pathname === "/v1/jobs") return ok([]);
    return new Response("{}", { status: 404 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(HUB)) delete process.env[k];
});

describe("estimates", () => {
  it("AC-3.1 a done task's actual minutes are the minutes of the blocks it used", async () => {
    const e = await import("@/lib/ops/estimates");
    e.noteEstimates(db, U, [{ id: "t1", estimate_min: 60, course: "Bio" }]);
    block("b1", "t1", "2026-11-20T14:00:00.000Z", "2026-11-20T14:45:00.000Z");
    block("b2", "t1", "2026-11-21T14:00:00.000Z", "2026-11-21T14:45:00.000Z");
    block("b3", "other", "2026-11-21T15:00:00.000Z", "2026-11-21T16:00:00.000Z");
    block("b4", "t1", "2026-11-24T14:00:00.000Z", "2026-11-24T15:00:00.000Z"); // future: not used
    e.recordActuals(db, U, ["t1"], new Date(NOW));
    expect(e.readEstimate(db, U, "t1")).toMatchObject({ first_estimate_min: 60, actual_min: 90, course: "Bio" });
    // a later estimate change does not replace the first estimate, and a second record changes nothing
    e.noteEstimates(db, U, [{ id: "t1", estimate_min: 10, course: "Bio" }]);
    e.recordActuals(db, U, ["t1"], new Date("2026-11-30T00:00:00.000Z"));
    expect(e.readEstimate(db, U, "t1")).toMatchObject({ first_estimate_min: 60, actual_min: 90 });
  });

  it("AC-3.1 a block still running counts up to now", async () => {
    const e = await import("@/lib/ops/estimates");
    e.noteEstimates(db, U, [{ id: "t2", estimate_min: 30, course: null }]);
    block("b5", "t2", "2026-11-23T13:40:00.000Z", "2026-11-23T14:30:00.000Z");
    e.recordActuals(db, U, ["t2"], new Date(NOW));
    expect(e.readEstimate(db, U, "t2")?.actual_min).toBe(20);
  });

  it("AC-3.2 the course multiplier is actual over first estimate, clamped, 1 with no samples", async () => {
    const e = await import("@/lib/ops/estimates");
    e.noteEstimates(db, U, [{ id: "a", estimate_min: 60, course: "Bio" }, { id: "b", estimate_min: 60, course: "bio" }, { id: "c", estimate_min: 10, course: "Chem" }]);
    block("x1", "a", "2026-11-20T14:00:00.000Z", "2026-11-20T15:30:00.000Z");
    block("x2", "b", "2026-11-20T16:00:00.000Z", "2026-11-20T17:00:00.000Z");
    block("x3", "c", "2026-11-20T18:00:00.000Z", "2026-11-20T19:00:00.000Z");
    e.recordActuals(db, U, ["a", "b", "c"], new Date(NOW));
    const m = e.courseMultipliers(db, U);
    expect(m.get("bio")).toBeCloseTo(1.25);
    expect(m.get("chem")).toBe(3); // 60/10 = 6, clamped
    expect(e.multiplierFor(m, "History")).toBe(1);
    expect(e.multiplierFor(m, " BIO ")).toBeCloseTo(1.25);
    expect(e.multiplierFor(m, null)).toBe(1);
  });

  it("AC-3.3 Plan my week applies the course multiplier to a task's estimate", async () => {
    db.prepare("INSERT INTO ops_task_estimates(user_id,task_id,course,first_estimate_min,actual_min,done_at) VALUES(?,?,?,?,?,?)").run(U, "old1", "Bio", 60, 90, NOW);
    hubTasks = [
      { id: "t9", source: "canvas", source_id: "c9", lane: "personal", kind: "homework", title: "Bio lab", url: null, due_at: "2026-11-27T22:00:00.000Z", estimate_min: 60, status: "open", important: false, meta: { course: "Bio" } },
      { id: "t8", source: "manual", source_id: "m8", lane: "personal", kind: "personal", title: "Other", url: null, due_at: "2026-11-27T22:00:00.000Z", estimate_min: 60, status: "open", important: false, meta: {} },
    ];
    const { runPlanWeek } = await import("@/lib/ops/plan");
    const r = await runPlanWeek(db, { id: U }, { dryRun: true, now: new Date(NOW) });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.blocks.filter((b) => b.ref_id === "t9").reduce((t, b) => t + mins(b), 0)).toBe(90);
    expect(r.blocks.filter((b) => b.ref_id === "t8").reduce((t, b) => t + mins(b), 0)).toBe(60);
  });

  it("AC-3.1 a real Plan my week run records actuals for tasks the hub reports done; a dry run writes nothing", async () => {
    const t = (id: string, status: string, estimate_min: number) =>
      ({ id, source: "canvas", source_id: id, lane: "personal", kind: "homework", title: id, url: null, due_at: "2026-11-27T22:00:00.000Z", estimate_min, status, important: false, meta: { course: "Bio" } });
    hubTasks = [t("n1", "open", 30)];
    const { runPlanWeek } = await import("@/lib/ops/plan");
    await runPlanWeek(db, { id: U }, { dryRun: true, now: new Date(NOW) });
    expect(db.prepare("SELECT count(*) AS n FROM ops_task_estimates").get()).toEqual({ n: 0 });

    const e = await import("@/lib/ops/estimates");
    e.noteEstimates(db, U, [{ id: "d1", estimate_min: 60, course: "Bio" }]);
    block("p1", "d1", "2026-11-20T14:00:00.000Z", "2026-11-20T14:45:00.000Z");
    block("p2", "d1", "2026-11-21T14:00:00.000Z", "2026-11-21T14:45:00.000Z");
    hubDone = [t("d1", "done", 60)];
    await runPlanWeek(db, { id: U }, { now: new Date(NOW) }); // no Google account here: the calendar write fails, the bookkeeping is done
    expect(e.readEstimate(db, U, "d1")).toMatchObject({ actual_min: 90 });
    expect(e.readEstimate(db, U, "n1")).toMatchObject({ first_estimate_min: 30, actual_min: null });
  });

  it("AC-3.2 the multiplier has a lower clamp of 0.5 and groups non-ASCII course names", async () => {
    const e = await import("@/lib/ops/estimates");
    e.noteEstimates(db, U, [{ id: "q", estimate_min: 100, course: "Économie" }]);
    block("q1", "q", "2026-11-20T14:00:00.000Z", "2026-11-20T14:20:00.000Z");
    e.recordActuals(db, U, ["q"], new Date(NOW));
    expect(e.multiplierFor(e.courseMultipliers(db, U), "économie")).toBe(0.5);
  });

  it("AC-3.3 a failing done-task list does not stop the plan", async () => {
    doneFails = true;
    hubTasks = [{ id: "t7", source: "manual", source_id: "m7", lane: "personal", kind: "personal", title: "X", url: null, due_at: "2026-11-27T22:00:00.000Z", estimate_min: 30, status: "open", important: false, meta: {} }];
    const { runPlanWeek } = await import("@/lib/ops/plan");
    const r = await runPlanWeek(db, { id: U }, { dryRun: true, now: new Date(NOW) });
    expect(r.status).toBe("ok");
  });

  it("AC-3.4 the estimates migration can run again", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { MIGRATIONS_DIR } = await import("@/lib/db");
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.startsWith("ops-") && f.includes("estimates"));
    expect(files.length).toBe(1);
    expect(() => db.exec(readFileSync(join(MIGRATIONS_DIR, files[0]), "utf8"))).not.toThrow();
  });
});
