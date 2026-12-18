process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate, openDb } from "@/lib/db";
import type { PlannerResult, SyncResult } from "@/lib/scheduler/contracts";
import { runForAllUsers, runForUser } from "@/lib/scheduler/run";
import { nextRuns, startScheduler } from "@/lib/scheduler/schedule";

const syncMock = vi.fn();
const plannerMock = vi.fn();
vi.mock("@/lib/integrations", () => ({ runSync: (...a: unknown[]) => syncMock(...a) }));
vi.mock("@/lib/planner", () => ({ runPlanner: (...a: unknown[]) => plannerMock(...a) }));

type Db = ReturnType<typeof openDb>;
const OK: SyncResult & PlannerResult = { status: "ok", summary: {} };
const iso = (ds: Date[]) => ds.map((d) => d.toISOString());
const localHour = (d: Date) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(d));
const offsetHours = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(d).find((x) => x.type === "timeZoneName")!.value;
  return Number(p.replace("GMT", ""));
};

function seed(db: Db, ids: string[]) {
  for (const id of ids)
    db.prepare("INSERT OR IGNORE INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
}
const rows = (db: Db, uid?: string) =>
  db.prepare(`SELECT * FROM agent_runs WHERE kind='scheduled' ${uid ? "AND user_id=?" : ""} ORDER BY user_id`)
    .all(...(uid ? [uid] : [])) as Record<string, unknown>[];

beforeEach(() => {
  vi.stubEnv("PLANNER_ENABLED", "1");
  syncMock.mockReset().mockResolvedValue(OK);
  plannerMock.mockReset().mockResolvedValue(OK);
  const db = getDb(); migrate(db);
  db.prepare("DELETE FROM agent_runs").run();
  db.prepare("DELETE FROM users").run();
});
const started: Array<{ stop: () => unknown } | undefined> = [];
afterEach(() => {
  for (const j of started.splice(0)) j?.stop();
  delete (globalThis as Record<string, unknown>).__plannerScheduler;
  vi.useRealTimers();
});

describe("nextRuns", () => {
  it("AC-7.1 gives 06:00,12:00,18:00 ET on 2026-11-12", () => {
    const from = new Date("2026-11-12T10:00:00Z"); // 05:00 ET
    expect(iso(nextRuns(from, 3))).toEqual([
      "2026-11-12T11:00:00.000Z", "2026-11-12T17:00:00.000Z", "2026-11-12T23:00:00.000Z",
    ]);
  });

  it("AC-7.2 fire times stay 06/12/18 local across DST changes", () => {
    for (const [from, off] of [
      ["2026-03-06T00:00:00Z", [-5, -4]],
      ["2026-10-30T00:00:00Z", [-4, -5]],
    ] as const) {
      const runs = nextRuns(new Date(from), 18); // 6 days
      expect(runs).toHaveLength(18);
      expect(runs.map(localHour)).toEqual(Array.from({ length: 6 }, () => [6, 12, 18]).flat());
      const times = runs.map((d) => d.getTime());
      expect(times.every((t, i) => i === 0 || t > times[i - 1])).toBe(true);
      const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
      for (let h = 0; h < 3; h++) {
        const days = runs.filter((r) => localHour(r) === [6, 12, 18][h]).map(day);
        expect(new Set(days).size).toBe(6);
      }
      const offs = new Set(runs.map(offsetHours));
      expect([...offs].sort()).toEqual([...off].sort());
    }
  });
});

describe("runForUser", () => {
  it("AC-7.4 writes one ok row with started_at and finished_at", async () => {
    const db = openDb(":memory:"); migrate(db); seed(db, ["u1"]);
    const id = await runForUser({ id: "u1", email: "u1@x.test" }, "cron",
      { runSync: syncMock, runPlanner: plannerMock, db, now: () => new Date("2026-11-12T11:00:00Z") });
    const r = rows(db, "u1");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id, status: "ok", kind: "scheduled", trigger: "cron" });
    expect(r[0].started_at).toBeTruthy();
    expect(r[0].finished_at).toBeTruthy();
    expect(JSON.parse(r[0].summary as string)).toHaveProperty("sync");
  });

  it("AC-7.4 sync throws: row error with text, planner still runs, other users run", async () => {
    const db = openDb(":memory:"); migrate(db); seed(db, ["u1", "u2"]);
    syncMock.mockRejectedValueOnce(new Error("boom"));
    const deps = { runSync: syncMock, runPlanner: plannerMock, db, now: () => new Date() };
    await runForUser({ id: "u1", email: "a" }, "cron", deps);
    await runForUser({ id: "u2", email: "b" }, "cron", deps);
    const [a, b] = rows(db);
    expect(a).toMatchObject({ user_id: "u1", status: "error" });
    expect(a.error as string).toContain("boom");
    expect(b).toMatchObject({ user_id: "u2", status: "ok" });
    expect(plannerMock).toHaveBeenCalledTimes(2);
  });

  it("AC-7.5 user with a running row is skipped without calling stubs", async () => {
    const db = openDb(":memory:"); migrate(db); seed(db, ["u1", "u2"]);
    db.prepare(`INSERT INTO agent_runs(id,user_id,kind,"trigger",status,started_at) VALUES('r0','u2','sync','cron','running',?)`)
      .run(new Date().toISOString());
    const deps = { runSync: syncMock, runPlanner: plannerMock, db, now: () => new Date() };
    const id1 = await runForUser({ id: "u1", email: "a" }, "manual", deps);
    const id2 = await runForUser({ id: "u2", email: "b" }, "manual", deps);
    const r1 = rows(db, "u1");
    const r2 = rows(db, "u2");
    expect(r1).toHaveLength(1);
    expect(r1[0]).toMatchObject({ id: id1, status: "ok" });
    expect(r2).toHaveLength(1);
    expect(r2[0]).toMatchObject({ id: id2, status: "skipped" });
    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(syncMock.mock.calls.every((c) => (c[0] as { id: string }).id === "u1")).toBe(true);
    expect(plannerMock.mock.calls.every((c) => (c[0] as { id: string }).id === "u1")).toBe(true);
  });

  it("AC-7.4 runForAllUsers: first user sync throws, second still ok, planner ran for both", async () => {
    const db = getDb(); migrate(db); seed(db, ["a1", "a2"]);
    syncMock.mockImplementation(async (u: { id: string }) => {
      if (u.id === "a1") throw new Error("boom");
      return OK;
    });
    await runForAllUsers("manual");
    const a1 = rows(db, "a1").at(-1)!;
    const a2 = rows(db, "a2").at(-1)!;
    expect(a1).toMatchObject({ status: "error" });
    expect(a1.error as string).toContain("boom");
    expect(a2).toMatchObject({ status: "ok" });
    const planned = plannerMock.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(planned).toContain("a1");
    expect(planned).toContain("a2");
  });
});

describe("scheduler", () => {
  it("AC-7.3 fires at 06:00 ET and 12:00 ET, sync then planner, once per user", async () => {
    const db = getDb(); migrate(db); seed(db, ["u1", "u2"]);
    const order: string[] = [];
    syncMock.mockImplementation(async (u: { id: string }) => { order.push(`s${u.id}`); return OK; });
    plannerMock.mockImplementation(async (u: { id: string }) => { order.push(`p${u.id}`); return OK; });
    vi.useFakeTimers({ now: new Date("2026-11-12T10:00:00Z") });
    const job = startScheduler();
    started.push(job);
    await vi.advanceTimersByTimeAsync(59.5 * 60_000); // 10:59:30Z, 30s before 06:00 ET
    expect(syncMock).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(90_000); // past 11:00Z
    expect(syncMock).toHaveBeenCalledTimes(2);
    expect(plannerMock).toHaveBeenCalledTimes(2);
    for (const id of ["u1", "u2"]) expect(order.indexOf(`s${id}`)).toBeLessThan(order.indexOf(`p${id}`));
    await vi.advanceTimersByTimeAsync(6 * 3600_000); // past 17:00Z
    expect(syncMock).toHaveBeenCalledTimes(4);
    expect(plannerMock).toHaveBeenCalledTimes(4);
    for (const id of ["u1", "u2"]) {
      const s = order.map((x, i) => (x === `s${id}` ? i : -1)).filter((i) => i >= 0);
      const p = order.map((x, i) => (x === `p${id}` ? i : -1)).filter((i) => i >= 0);
      expect(s).toHaveLength(2);
      expect(p).toHaveLength(2);
      s.forEach((si, k) => expect(si).toBeLessThan(p[k]));
    }
  });

  it("AC-7.6 startScheduler twice yields one job and one run per user", async () => {
    const db = getDb(); migrate(db); seed(db, ["u1", "u2"]);
    vi.useFakeTimers({ now: new Date("2026-11-12T10:59:00Z") });
    const a = startScheduler();
    const b = startScheduler();
    started.push(a, b);
    expect(a).toBeDefined();
    expect(b).toBe(a);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(syncMock).toHaveBeenCalledTimes(2);
  });
});
