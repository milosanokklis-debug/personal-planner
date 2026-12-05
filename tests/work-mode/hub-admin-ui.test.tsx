// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsPanel, CostPanel } from "@/components/work-mode/hub-admin-panels";
import { NOT_FOUND, emptyUsageFixture, usageFixture } from "../fixtures/hub-admin";

let urls: string[] = [];
let answer: (url: URL) => Response = () => Response.json(NOT_FOUND, { status: 404 });
beforeEach(() => {
  urls = [];
  answer = (u) => Response.json({ value: usageFixture(u.searchParams.get("by") as "agent", u.searchParams.get("range") as "7d") });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(u);
    return answer(new URL(u, "http://localhost"));
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const full = { value: usageFixture("agent", "7d") };
const region = (name: string) => screen.getByRole("region", { name });

describe("Agents panel", () => {
  it("shows a row per agent with runs, cost, success rate and minutes per run", () => {
    render(<AgentsPanel initial={full} />);
    const row = within(region("Agents")).getByRole("row", { name: /ops-builder/ });
    expect(row.textContent).toContain("75%");
    expect(row.textContent).toContain("$12.50");
    expect(within(row).getByRole("img", { name: /ops-builder cost per day/ })).toBeTruthy();
    expect(within(region("Agents")).getByRole("button", { name: "7d" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("with no runs, or an old hub, it shows No data yet.", () => {
    render(<AgentsPanel initial={{ value: emptyUsageFixture() }} />);
    expect(within(region("Agents")).getByText("No data yet.")).toBeTruthy();
    cleanup();
    render(<AgentsPanel initial={{ value: null }} />);
    expect(within(region("Agents")).getByText("No data yet.")).toBeTruthy();
  });

  it("a range switch loads that range, showing Loading meanwhile; a 503 shows an alert and Cost still renders", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    vi.mocked(fetch).mockImplementationOnce(async (u) => {
      urls.push(String(u));
      await held;
      return answer(new URL(String(u), "http://localhost"));
    });
    render(<><AgentsPanel initial={full} /><CostPanel initial={full} /></>);
    fireEvent.click(within(region("Agents")).getByRole("button", { name: "30d" }));
    expect(within(region("Agents")).getByText("Loading…")).toBeTruthy();
    release();
    expect((await within(region("Agents")).findByRole("alert")).textContent).toBe("The hub is unavailable.");
    expect(urls).toEqual(["/api/ops/hub-admin/usage?by=agent&range=30d"]);
    expect(within(region("Cost")).queryByRole("alert")).toBeNull();
    expect(within(region("Cost")).getByRole("row", { name: /ops-builder/ })).toBeTruthy();
  });
});

describe("Cost panel", () => {
  it("shows the total, each key's cost and share, and the daily cost bars", () => {
    render(<CostPanel initial={full} />);
    const cost = region("Cost");
    expect(cost.textContent).toContain("$17.00");
    const row = within(cost).getByRole("row", { name: /ops-builder/ });
    expect(row.textContent).toContain("$12.50");
    expect(row.textContent).toContain("74%");
    expect(within(cost).getByRole("img", { name: /Cost per day/ })).toBeTruthy();
  });

  it("clicking 30d fetches by=agent&range=30d; clicking repo fetches by=repo", async () => {
    render(<CostPanel initial={full} />);
    const cost = region("Cost");
    fireEvent.click(within(cost).getByRole("button", { name: "30d" }));
    await waitFor(() => expect(urls).toEqual(["/api/ops/hub-admin/usage?by=agent&range=30d"]));
    expect(within(cost).getByRole("button", { name: "30d" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(cost).getByRole("button", { name: "repo" }));
    await waitFor(() => expect(urls.at(-1)).toBe("/api/ops/hub-admin/usage?by=repo&range=30d"));
    expect(await within(cost).findByRole("row", { name: /acme\/api/ })).toBeTruthy();
  });

  it("an error answer shows its alert", () => {
    render(<CostPanel initial={{ error: "The hub refused the planner." }} />);
    expect(within(region("Cost")).getByRole("alert").textContent).toBe("The hub refused the planner.");
  });
});
