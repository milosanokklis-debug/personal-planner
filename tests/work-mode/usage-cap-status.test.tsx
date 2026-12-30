// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RunTotals } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageCapField } from "@/components/work-mode/usage-cap-field";
import { weeklyShare } from "@/lib/ops/projects-shape";

const T = (cost: number): RunTotals => ({ runs: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: cost, num_turns: 1 });
const RESET = Date.parse("2026-12-24T14:00:00Z") / 1000;
const fetchMock = vi.fn(async () => Response.json({ ok: true }));
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

describe("cap status: held or not, and until when", () => {
  it("weeklyShare names the weekly reset as until when over, none when under", () => {
    expect(weeklyShare({ totals: T(100), projects: T(62) }, 50, { pct: 100, resets_at: RESET })).toMatchObject({ over: true, until: RESET });
    expect(weeklyShare({ totals: T(100), projects: T(30) }, 50, { pct: 100, resets_at: RESET })).toMatchObject({ over: false, until: null });
  });

  it("over the cap: a bar of share against cap, on hold until the reset in red, own and repeating jobs still run", () => {
    render(<UsageCapField lane="work" cap={50} share={weeklyShare({ totals: T(100), projects: T(62) }, 50, { pct: 100, resets_at: RESET })} />);
    expect(screen.getByRole("img", { name: /^Project share against the 50% cap: Projects 62/ })).toBeTruthy();
    const held = screen.getByText("Project jobs are on hold until Thu 9:00 AM EST");
    expect(held.className).toContain("text-wm-red");
    expect(screen.getByText("Your own and repeating jobs still run")).toBeTruthy();
  });

  it("under the cap: project jobs run with the share of the cap", () => {
    render(<UsageCapField lane="work" cap={50} share={weeklyShare({ totals: T(100), projects: T(30) }, 50, { pct: 100, resets_at: RESET })} />);
    expect(screen.getByText("Project jobs run: 30% of 50% used")).toBeTruthy();
    expect(screen.queryByText(/on hold/)).toBeNull();
  });

  it("no weekly reading: the cap is not applied", () => {
    render(<UsageCapField lane="work" cap={50} share={weeklyShare({ totals: T(100), projects: T(30) }, 50, null)} />);
    expect(screen.getByText("No usage reading yet: the cap is not applied")).toBeTruthy();
  });

  it("saving on the hub lane PUTs the hub lane's setting", async () => {
    render(<UsageCapField lane="hub" cap={50} share={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/ops/settings", expect.objectContaining({ method: "PUT", body: JSON.stringify({ project_usage_cap_pct_hub: 50 }) }));
  });
});
