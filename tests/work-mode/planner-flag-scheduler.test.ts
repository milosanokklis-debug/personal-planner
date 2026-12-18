process.env.DATABASE_PATH = ":memory:";

import { readFileSync } from "node:fs";
import { Cron } from "croner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { runForAllUsers } from "@/lib/scheduler/run";
import { startScheduler } from "@/lib/scheduler/schedule";

const syncMock = vi.fn();
const plannerMock = vi.fn();
vi.mock("@/lib/integrations", () => ({ runSync: (...a: unknown[]) => syncMock(...a) }));
vi.mock("@/lib/planner", () => ({ runPlanner: (...a: unknown[]) => plannerMock(...a) }));

const g = globalThis as { __plannerScheduler?: { stop: () => void } };
const runs = () => (getDb().prepare("SELECT COUNT(*) AS n FROM agent_runs").get() as { n: number }).n;

beforeEach(() => {
  syncMock.mockReset().mockResolvedValue({ status: "ok", summary: {} });
  plannerMock.mockReset().mockResolvedValue({ status: "ok", summary: {} });
  const db = getDb(); migrate(db);
  db.prepare("DELETE FROM agent_runs").run();
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
});
afterEach(() => {
  g.__plannerScheduler?.stop();
  delete g.__plannerScheduler;
  vi.unstubAllEnvs();
});

describe("in-app scheduler and PLANNER_ENABLED", () => {
  it("off: no cron, no sync or planner run, no agent_runs row", async () => {
    vi.stubEnv("PLANNER_ENABLED", "");
    expect(startScheduler()).toBeUndefined();
    expect(g.__plannerScheduler).toBeUndefined();
    await runForAllUsers("cron");
    expect(syncMock).not.toHaveBeenCalled();
    expect(plannerMock).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("on: the cron starts and runForAllUsers syncs and plans once", async () => {
    vi.stubEnv("PLANNER_ENABLED", "1");
    expect(startScheduler()).toBeInstanceOf(Cron);
    await runForAllUsers("cron");
    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(plannerMock).toHaveBeenCalledTimes(1);
  });

  it("the ops ticker keeps its proposals loop and still starts from instrumentation", () => {
    expect(readFileSync("src/lib/ops/tick.ts", "utf8")).toMatch(/name: "proposals"/);
    expect(readFileSync("src/instrumentation.ts", "utf8")).toMatch(/startOpsTicker\(\)/);
  });
});
