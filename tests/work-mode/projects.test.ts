import { describe, expect, it } from "vitest";
import type { Project, ProjectSection, ProjectSummary, RunTotals } from "@ops-hub/client";
import { capKey, sectionProgress, usageRows, weeklyShare } from "@/lib/ops/projects-shape";

const section = (key: string, state: ProjectSection["state"]): ProjectSection => ({
  key, position: 0, title: key, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
  created_at: "", updated_at: "", state, job: null,
});
const T = (cost: number): RunTotals => ({ runs: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: cost, num_turns: 1 });
const use = (runs: number, cost: number) => ({ runs, cost_usd: cost, input_tokens: runs * 10, output_tokens: runs });

describe("project data helper", () => {
  it("step 3: done/total from a project's sections (done, running, skipped, failed)", () => {
    expect(sectionProgress([section("a", "done"), section("b", "done"), section("c", "active"), section("d", "skipped"), section("e", "failed")]))
      .toEqual({ done: 2, total: 5 });
    expect(sectionProgress([])).toEqual({ done: 0, total: 0 });
  });

  it("step 3: done/total from a project summary's counts", () => {
    const counts: ProjectSummary["sections"] = { total: 4, done: 1, failed: 1, active: 1, ready: 0, blocked: 0, skipped: 1 };
    expect(sectionProgress(counts)).toEqual({ done: 1, total: 4 });
  });

  it("step 3: counted and manual usage stay apart", () => {
    const rows = usageRows({ usage: use(7, 12.4), usage_manual: use(1, 0.9) } as Pick<Project, "usage" | "usage_manual">);
    expect(rows.map((r) => [r.counted, r.usage.runs, r.usage.cost_usd])).toEqual([[true, 7, 12.4], [false, 1, 0.9]]);
  });

  it("step 3: a weekly project share of 30 with cap 50 reads '30% of the week, cap 50%'", () => {
    expect(weeklyShare({ totals: T(10), projects: T(3) }, 50)).toEqual({ pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%" });
    expect(weeklyShare({ totals: T(10), projects: T(6) }, 50)).toMatchObject({ pct: 60, over: true });
    expect(weeklyShare({ totals: T(0), projects: T(0) }, 50)).toMatchObject({ pct: 0, text: "0% of the week, cap 50%" });
  });

  it("step 3: no summary or no projects field (older hub) gives no share", () => {
    expect(weeklyShare(null, 50)).toBeNull();
    expect(weeklyShare({ totals: T(10) } as never, 50)).toBeNull();
  });

  it("step 3: each lane has its own cap setting", () => {
    expect(capKey("personal")).toBe("project_usage_cap_pct");
    expect(capKey("work")).toBe("project_usage_cap_pct_work");
  });
});
