// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const job = (id: string, over: Partial<Job> = {}): Job => ({
  id, lane: "personal", repo: "o/r", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("JobsLaneTabs", () => {
  it("Personal and Work tabs (no All), the active one marked, each with its accent", async () => {
    const { JobsLaneTabs } = await import("@/components/ops/jobs-lane-tabs");
    render(<JobsLaneTabs lane="work" />);
    const nav = screen.getByRole("navigation", { name: "Lane" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Personal", "Work"]);
    const [personal, work] = links;
    expect(personal.getAttribute("href")).toBe("/ops/jobs?lane=personal");
    expect(work.getAttribute("href")).toBe("/ops/jobs?lane=work");
    expect(work.getAttribute("aria-current")).toBe("page");
    expect(personal.getAttribute("aria-current")).toBeNull();
    expect(work.className).toContain("text-wm-blue");
    cleanup();
    render(<JobsLaneTabs lane="personal" />);
    const p = screen.getByRole("link", { name: "Personal" });
    expect(p.getAttribute("aria-current")).toBe("page");
    expect(p.className).toContain("text-wm-green");
  });
});

describe("JobRow lane badge", () => {
  it("shows the lane as a badge with the lane's accent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[job("w", { lane: "work" }), job("p")]} />);
    expect(screen.getByTestId("lane-w").textContent).toBe("work");
    expect(screen.getByTestId("lane-w").className).toContain("text-wm-blue");
    expect(screen.getByTestId("lane-p").className).toContain("text-wm-green");
  });
});
