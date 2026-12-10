import { describe, expect, it } from "vitest";
import type { AuditorKey } from "@ops-hub/client";
import { AUDITOR_KEYS, TEST_RUN_KEYS, agentRows, healthParts, sample, windowDays } from "@/lib/ops/hub-admin-stats";
import { NOW, emptyHealthFixture, emptyUsageFixture, healthFixture, usageFixture } from "../fixtures/hub-admin";

const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const part = (h: ReturnType<typeof healthFixture>, group: string, name: string) => healthParts(h, NOW).find((p) => p.group === group && p.name === name);

describe("agentRows", () => {
  it("gives runs, cost, tokens, turns, success rate and minutes per run per agent", () => {
    const [builder] = agentRows(usageFixture("agent", "7d"));
    expect(builder).toMatchObject({ label: "ops-builder", runs: 4, costUsd: 12.5, tokens: 2_400_000, turns: 120, successRate: 0.75, minPerRun: 2 });
  });

  it("a null key reads as (none); 0 runs has no success rate or minutes per run", () => {
    const u = usageFixture("agent", "7d");
    u.rows.push({ ...u.rows[0], key: "idle-agent", runs: 0, failures: 0, duration_ms: 0 });
    const rows = agentRows(u);
    expect(rows.map((r) => r.label)).toEqual(["ops-builder", "ops-qualifier", "(none)", "idle-agent"]);
    expect(rows[3]).toMatchObject({ successRate: null, minPerRun: null });
  });

  it("the trend is the daily cost over every day of the window, 0 on days without runs", () => {
    const u = usageFixture("agent", "7d");
    const days = windowDays(u);
    expect(days).toHaveLength(7);
    expect(days[0]).toBe(u.since_day);
    expect(days.at(-1)).toBe("2026-12-05");
    const [builder, qualifier, none] = agentRows(u);
    expect(builder.trend).toEqual([0, 0, 0, 0, 3, 6.5, 3]);
    expect(qualifier.trend).toEqual([0, 0, 0, 0, 0, 3, 1.25]);
    expect(none.trend).toEqual([0, 0, 0, 0, 0, 0, 0.25]);
  });

  it("an empty answer gives no rows", () => {
    expect(agentRows(emptyUsageFixture())).toEqual([]);
  });
});

describe("healthParts", () => {
  it("a fresh device is green; a heartbeat 20 min old is amber, 40 min old or none is red", () => {
    const h = healthFixture();
    expect(part(h, "Devices", "zeepo")?.tone).toBe("green");
    h.devices[0].last_heartbeat_at = ago(20);
    expect(part(h, "Devices", "zeepo")).toMatchObject({ tone: "amber", reason: expect.stringContaining("over 10 min") });
    h.devices[0].last_heartbeat_at = ago(40);
    expect(part(h, "Devices", "zeepo")).toMatchObject({ tone: "red", reason: expect.stringContaining("over 30 min") });
    h.devices[0].last_heartbeat_at = null;
    expect(part(h, "Devices", "zeepo")?.tone).toBe("red");
  });

  it("low disk or high swap is amber", () => {
    const h = healthFixture();
    h.devices[0].metrics = { ...h.devices[0].metrics!, disk_free_gb: 9 };
    expect(part(h, "Devices", "zeepo")).toMatchObject({ tone: "amber", reason: expect.stringContaining("under 15 GB") });
    h.devices[0].metrics = { ...h.devices[0].metrics!, disk_free_gb: 80, swap_pct: 70 };
    expect(part(h, "Devices", "zeepo")).toMatchObject({ tone: "amber", reason: expect.stringContaining("over 50%") });
  });

  it("cron: over 5 min amber, over 15 min or never red", () => {
    const h = healthFixture();
    expect(part(h, "Cron", "cron")?.tone).toBe("green");
    h.cron.last_run_at = ago(8);
    expect(part(h, "Cron", "cron")).toMatchObject({ tone: "amber", reason: expect.stringContaining("over 5 min") });
    h.cron.last_run_at = ago(16);
    expect(part(h, "Cron", "cron")).toMatchObject({ tone: "red", reason: expect.stringContaining("over 15 min") });
    h.cron.last_run_at = null;
    expect(part(h, "Cron", "cron")?.tone).toBe("red");
  });

  it("a timer older than 26 h or never run is amber", () => {
    const h = healthFixture();
    expect(part(h, "Timers", "zeepo sweep")?.tone).toBe("green");
    h.devices[0].timers = { ...h.devices[0].timers!, sweep: ago(27 * 60), clean: null };
    expect(part(h, "Timers", "zeepo sweep")).toMatchObject({ tone: "amber", reason: expect.stringContaining("over 26 h") });
    expect(part(h, "Timers", "zeepo clean")?.tone).toBe("amber");
  });

  it("outbox: oldest over 15 min amber, over 60 min red", () => {
    const h = healthFixture();
    expect(part(h, "Outbox", "outbox")?.tone).toBe("green");
    h.outbox = { pending: 3, oldest_at: ago(20) };
    expect(part(h, "Outbox", "outbox")).toMatchObject({ tone: "amber", reason: expect.stringContaining("over 15 min") });
    h.outbox = { pending: 3, oldest_at: ago(61) };
    expect(part(h, "Outbox", "outbox")).toMatchObject({ tone: "red", reason: expect.stringContaining("over 60 min") });
  });

  it("a feed whose last error is after its last success is red", () => {
    const h = healthFixture();
    expect(part(h, "Feeds", "zeepo scholarships")?.tone).toBe("green");
    h.feeds[0] = { ...h.feeds[0], last_error_at: ago(5), last_error: "HTTP 500" };
    expect(part(h, "Feeds", "zeepo scholarships")).toMatchObject({ tone: "red", reason: expect.stringContaining("HTTP 500") });
  });

  it("a red CI run is red; an auditor that errored or was killed is red", () => {
    const h = healthFixture();
    expect(part(h, "CI", "acme/api ci")?.tone).toBe("red");
    expect(part(h, "CI", "acme/web ci")?.tone).toBe("green");
    expect(part(h, "Auditors", "auditor:code")?.tone).toBe("green");
    h.auditors[0].last_outcome = "killed";
    expect(part(h, "Auditors", "auditor:code")?.tone).toBe("red");
  });

  it("empty health has no device, timer, feed, CI or auditor parts", () => {
    expect(healthParts(emptyHealthFixture(), NOW).map((p) => p.group)).toEqual(["Cron", "Outbox"]);
  });
});

describe("sample", () => {
  it("keeps at most 168 points, oldest first and the newest last", () => {
    const xs = Array.from({ length: 2000 }, (_, i) => i);
    const s = sample(xs);
    expect(s).toHaveLength(168);
    expect(s[0]).toBeLessThan(s[1]);
    expect(s.at(-1)).toBe(1999);
    expect(sample([1, 2, 3])).toEqual([1, 2, 3]);
  });
});

describe("auditor keys", () => {
  it("know agent-improver, which takes a test run", () => {
    const k: AuditorKey = "agent-improver";
    expect(AUDITOR_KEYS).toContain(k);
    expect(TEST_RUN_KEYS).toContain(k);
  });

  it("know hub-improver, which takes a test run", () => {
    const k: AuditorKey = "hub-improver";
    expect(AUDITOR_KEYS).toContain(k);
    expect(TEST_RUN_KEYS).toContain(k);
  });
});
