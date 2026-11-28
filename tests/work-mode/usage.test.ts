process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import type { UsageState } from "@ops-hub/client";
import { migrate, openDb, type Db } from "@/lib/db";
import { firstUsageSample, listUsageSamples, recordUsage } from "@/lib/ops/usage-samples";
import { usageSeries } from "@/lib/ops/work-mode-stats";

const st = (lane: "work" | "personal", state: "ok" | "near_limit"): UsageState => ({ lane, state, set_at: "2026-11-27T00:00:00Z", expires_at: null });
const T0 = Date.parse("2026-11-27T12:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000);

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});

describe("quota usage sampler", () => {
  it("inserts the first state and any change, skips an unchanged state within 15 minutes", () => {
    expect(recordUsage(db, [st("work", "ok"), st("personal", "ok")], at(0))).toBe(2);
    expect(recordUsage(db, [st("work", "ok"), st("personal", "ok")], at(1))).toBe(0);
    expect(recordUsage(db, [st("work", "near_limit"), st("personal", "ok")], at(5))).toBe(1);
    expect(recordUsage(db, [st("work", "near_limit"), st("personal", "ok")], at(14))).toBe(0);
    // 15 minutes after the last personal sample: written again even though unchanged
    expect(recordUsage(db, [st("work", "near_limit"), st("personal", "ok")], at(15))).toBe(1);
    expect(firstUsageSample(db)).toBe(at(0).toISOString());
  });

  it("reads back a series for the chart, including the sample just before the window", () => {
    recordUsage(db, [st("work", "ok")], at(-60 * 24 * 10));
    recordUsage(db, [st("work", "near_limit")], at(0));
    recordUsage(db, [st("work", "ok")], at(60));
    const now = T0 + 120 * 60_000;
    const samples = listUsageSamples(db, new Date(now - 7 * 86_400_000));
    expect(samples.map((s) => s.state)).toEqual(["ok", "near_limit", "ok"]);
    const work = usageSeries(samples, now, 7).lanes.find((l) => l.lane === "work")!;
    expect(work.segments.map((s) => s.state)).toEqual(["ok", "near_limit", "ok"]);
    expect(work.segments[0].from).toBe(new Date(now - 7 * 86_400_000).toISOString());
  });

  it("ignores unknown lanes or states", () => {
    expect(recordUsage(db, [{ lane: "x", state: "ok" } as unknown as UsageState, { lane: "work", state: "full" } as unknown as UsageState], at(0))).toBe(0);
  });
});
