// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BarList, Donut, DotMatrix, Heatmap, LineArea, UsageBands } from "@/components/work-mode/charts";

afterEach(cleanup);

const days = ["2026-11-25", "2026-11-26", "2026-11-27"];
const SERIES = [{ key: "jobs", label: "Jobs", color: "blue" }, { key: "tasks", label: "Tasks", color: "green" }];

describe("work mode charts", () => {
  it("dot matrix: one image with a summary; hidden series drop out; all zero is the empty state", () => {
    const columns = days.map((day, i) => ({ day, values: [i, 1] }));
    const { rerender } = render(<DotMatrix columns={columns} series={SERIES} label="Activity" empty="No activity yet" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Activity: 6 in 3 days, peak 3 on Nov 27");
    rerender(<DotMatrix columns={columns} series={SERIES} hidden={["tasks"]} label="Activity" empty="No activity yet" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Activity: 3 in 3 days, peak 2 on Nov 27");
    rerender(<DotMatrix columns={days.map((day) => ({ day, values: [0, 0] }))} series={SERIES} label="Activity" empty="No activity yet" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("No activity yet")).toBeTruthy();
  });

  it("line chart sums both series; empty is the empty state", () => {
    const { rerender } = render(<LineArea points={days.map((day, i) => ({ day, a: i, b: 1 }))} labels={["Opened", "Closed"]} label="PRs" empty="No PRs" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("PRs: 3 opened, 3 closed in 3 days");
    rerender(<LineArea points={[]} labels={["Opened", "Closed"]} label="PRs" empty="No PRs" />);
    expect(screen.getByText("No PRs")).toBeTruthy();
  });

  it("donut lists its slices; zero total is the empty state", () => {
    const { rerender } = render(<Donut slices={[{ label: "Done", value: 3, color: "g" }, { label: "Failed", value: 1, color: "r" }]} center="75%" sub="success" label="Jobs" empty="No jobs" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Jobs: Done 3, Failed 1");
    rerender(<Donut slices={[{ label: "Done", value: 0, color: "g" }]} center="–" sub="" label="Jobs" empty="No jobs" />);
    expect(screen.getByText("No jobs")).toBeTruthy();
  });

  it("bar list and heatmap summarise; empty data shows the empty state", () => {
    render(<BarList bars={[{ label: "Open", value: 2 }, { label: "Done", value: 5 }]} label="Tasks by status" empty="No tasks" />);
    expect(screen.getByRole("img", { name: "Tasks by status: Open 2, Done 5" })).toBeTruthy();
    render(<Heatmap days={[{ day: days[0], total: 0 }, { day: days[1], total: 4 }, { day: days[2], total: null }]} label="Heatmap" empty="No events" />);
    expect(screen.getByRole("img", { name: "Heatmap: active on 1 of 3 days, busiest day 4 events" })).toBeTruthy();
    cleanup();
    render(<><BarList bars={[]} label="B" empty="No tasks" /><Heatmap days={[]} label="H" empty="No events" /></>);
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.getByText("No tasks")).toBeTruthy();
    expect(screen.getByText("No events")).toBeTruthy();
  });

  it("usage bands summarise near-limit spells; no samples is the empty state", () => {
    const from = "2026-11-20T00:00:00Z";
    const to = "2026-11-27T00:00:00Z";
    const { rerender } = render(<UsageBands lanes={[{ label: "Work", segments: [{ from, to: "2026-11-21T00:00:00Z", state: "ok" }, { from: "2026-11-21T00:00:00Z", to, state: "near_limit" }] }, { label: "Personal", segments: [] }]} from={from} to={to} label="Quota" empty="Collecting" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Quota: Work near the limit 1 times, Personal near the limit 0 times");
    rerender(<UsageBands lanes={[{ label: "Work", segments: [] }]} from={from} to={to} label="Quota" empty="Collecting" />);
    expect(screen.getByText("Collecting")).toBeTruthy();
  });
});
