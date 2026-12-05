import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonClient } from "@/lib/ops/hub";

// Resource budget: the usage panel polls every 60 s, but the 7-day run summary is read from the hub at most every
// 30 minutes and the 1-day summary at most every 5 minutes; the other parts stay fresh on every poll.
const T0 = Date.parse("2026-12-05T12:00:00Z");

beforeEach(() => vi.resetModules());

function client() {
  const n = { windows: 0, day: 0, week: 0, runs: 0, prs: 0 };
  const c = {
    getUsageWindows: async () => (n.windows++, []),
    runSummary: async (q: { days: 1 | 7 }) => (q.days === 1 ? n.day++ : n.week++, { days: q.days, read: q.days === 1 ? n.day : n.week }),
    listRuns: async () => (n.runs++, []),
    listPrs: async () => (n.prs++, []),
  } as unknown as PersonClient;
  return { c, n };
}

describe("usage panel hub cadence", () => {
  it("over 30 minutes of 60 s polls: days=7 twice, days=1 every 5 minutes, the rest every poll", async () => {
    const { fetchLaneUsage } = await import("@/lib/ops/work-mode-usage");
    const { c, n } = client();
    let last;
    for (let m = 0; m <= 30; m++) last = await fetchLaneUsage(c, "work", T0 + m * 60_000);
    expect(n.week).toBe(2);
    expect(n.day).toBe(7);
    expect(n.windows).toBe(31);
    expect(n.runs).toBe(62);
    expect(n.prs).toBe(31);
    expect(last!.summaries).toEqual({ 1: { days: 1, read: 7 }, 7: { days: 7, read: 2 } });
  });

  it("each lane keeps its own summaries", async () => {
    const { fetchLaneUsage } = await import("@/lib/ops/work-mode-usage");
    const { c, n } = client();
    await fetchLaneUsage(c, "work", T0);
    await fetchLaneUsage(c, "personal", T0);
    expect(n.week).toBe(2);
    expect(n.day).toBe(2);
  });
});
