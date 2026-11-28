// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Last7Days, StatStrip } from "@/components/ops/stat-tiles";
import type { OpsStats } from "@/lib/ops/work-mode-stats";

afterEach(cleanup);

const series = ["2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"].map((day, i) => ({ day, done: i === 6 ? 2 : 0, failed: i === 5 ? 1 : 0, prs: i === 4 ? 3 : 0 }));
const full: OpsStats = {
  byState: [{ key: "awaiting_approval", count: 2 }, { key: "building", count: 4 }, { key: "done", count: 7 }],
  buildTime: { medianMs: 80 * 60_000, n: 5 },
  passRate: { rate: 0.75, passed: 3, total: 4 },
  devops: 2,
  helpmee: 1,
  last7: { done: 2, failed: 1, prs: 3, buildTime: { medianMs: 35 * 60_000, n: 3 }, series },
};
const empty: OpsStats = { byState: [], buildTime: { medianMs: null, n: 0 }, passRate: { rate: null, passed: 0, total: 0 }, devops: 0, helpmee: 0, last7: { done: 0, failed: 0, prs: 0, buildTime: { medianMs: null, n: 0 }, series } };

/** The dd values of the tile with this label. */
const tile = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;

describe("StatStrip", () => {
  it("shows each label with its value and the hints for derived numbers", () => {
    render(<StatStrip stats={full} />);
    const strip = screen.getByRole("region", { name: "Job statistics" });
    expect(within(strip).getByText("awaiting approval").nextSibling?.textContent).toBe("2");
    expect(within(strip).getByText("building").nextSibling?.textContent).toBe("4");
    expect(within(tile("Build time")).getByText("1h 20m")).toBeTruthy();
    expect(within(tile("Build time")).getByText(/median, build start to PR \(approx\.\) · 5 jobs/)).toBeTruthy();
    expect(within(tile("PR pass rate")).getByText("75%")).toBeTruthy();
    expect(within(tile("PR pass rate")).getByText(/3 of 4 closed PRs/)).toBeTruthy();
    expect(within(tile("Devops")).getByText("2")).toBeTruthy();
    expect(within(tile("HELPMEE")).getByText("1")).toBeTruthy();
    expect(within(tile("Last 7 days")).getByText("2 done · 1 failed · 3 PRs")).toBeTruthy();
    expect(within(tile("Last 7 days")).getByText(/35m/)).toBeTruthy();
  });

  it("shows a dash for unknown numbers", () => {
    render(<StatStrip stats={empty} />);
    for (const label of ["Jobs per state", "Build time", "PR pass rate"]) expect(within(tile(label)).getByText("–")).toBeTruthy();
    expect(within(tile("PR pass rate")).getByText("no closed PRs yet")).toBeTruthy();
  });

  it("the per-day strip labels each day and each number in text", () => {
    render(<Last7Days series={series} />);
    const days = within(screen.getByRole("list", { name: "Per day, last 7 days" })).getAllByRole("listitem");
    expect(days).toHaveLength(7);
    expect(days[6].textContent).toContain("Nov 27");
    expect(days[6].textContent).toContain("done 2");
    expect(days[4].textContent).toContain("PRs 3");
  });
});

describe("cn", () => {
  it("lets rounded-tile override a shared radius class", async () => {
    const { cn } = await import("@/lib/utils");
    expect(cn("rounded-xl border", "rounded-tile")).toBe("border rounded-tile");
  });
});
