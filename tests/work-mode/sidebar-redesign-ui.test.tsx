// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

// Every sidebar feature survives the redesign, and the new cyber details are decoration only.
const BOARD: LaneBoard = {
  lane: "work",
  repos: [
    { repo: "acme/api", status: "running", openQuestions: 1, lastActivity: null, jobs: [
      { id: "j1", title: "Rate limits", repo: "acme/api", relatedRepos: [], state: "building", flags: [], openQuestions: 1, lastActivity: null },
    ] },
  ],
  projects: [{ id: "proj-1", title: "Search", state: "active", drive: "plan", done: 1, total: 2 }],
};
const IDLE: LaneBoard = { lane: "personal", repos: [{ repo: "me/site", status: "idle", openQuestions: 0, lastActivity: null, jobs: [] }], projects: [] };
const aside = () => within(document.querySelector("aside") as HTMLElement);
afterEach(() => {
  cleanup();
  document.cookie = "wm_sidebar=; path=/; max-age=0";
});

describe("redesigned sidebar", () => {
  it("keeps the Dashboard, Console and New job links and no Back to calendar", () => {
    render(<WorkShell lane="work" board={BOARD} activeView="console"><p>page</p></WorkShell>);
    expect(aside().getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/ops/work-mode?lane=work");
    expect(aside().getByRole("link", { name: "Console" }).getAttribute("href")).toBe("/ops/work-mode/console?lane=work");
    expect(aside().getByRole("link", { name: "Console" }).getAttribute("aria-current")).toBe("page");
    expect(aside().getByRole("link", { name: "New job" }).getAttribute("href")).toBe("/ops/work-mode/new?lane=work");
    expect(aside().queryByRole("link", { name: "Back to calendar" })).toBeNull();
    expect(aside().getAllByRole("link").some((a) => a.getAttribute("href") === "/calendar")).toBe(false);
  });

  it("keeps the Sidebar view switch between Projects and Live jobs", () => {
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    const group = within(aside().getByRole("group", { name: "Sidebar view" }));
    expect(aside().getByRole("navigation", { name: "Projects" })).toBeTruthy();
    fireEvent.click(group.getByRole("button", { name: "Jobs" }));
    expect(group.getByRole("button", { name: "Jobs" }).getAttribute("aria-pressed")).toBe("true");
    const jobs = within(aside().getByRole("navigation", { name: "Live jobs" }));
    expect(jobs.getByRole("link", { name: /Rate limits/ }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
    fireEvent.click(group.getByRole("button", { name: "Projects" }));
    expect(within(aside().getByRole("navigation", { name: "Projects" })).getByRole("link", { name: /Search/ }).getAttribute("href")).toBe("/ops/work-mode/project/proj-1");
  });

  it("keeps the Lane switch", () => {
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    const lane = within(aside().getByRole("navigation", { name: "Lane" }));
    expect(lane.getByRole("link", { name: "Work" }).getAttribute("aria-current")).toBe("page");
    expect(lane.getByRole("link", { name: "Personal" }).getAttribute("href")).toBe("/ops/work-mode?lane=personal");
  });

  it("opens and closes the phone drawer with the same sidebar", () => {
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    const open = screen.getByRole("button", { name: "Open sidebar" });
    fireEvent.click(open);
    const drawer = within(screen.getByRole("dialog", { name: "Sidebar" }));
    expect(drawer.getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(drawer.getByRole("navigation", { name: "Lane" })).toBeTruthy();
    fireEvent.click(drawer.getByRole("button", { name: "Close sidebar" }));
    expect(screen.queryByRole("dialog", { name: "Sidebar" })).toBeNull();
    fireEvent.click(open);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Sidebar" })).toBeNull();
  });

  it("draws the signal rail and the grid as hidden, inert decoration", () => {
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    const rail = document.querySelector("aside [data-wm-decor='signal-rail']");
    const grid = document.querySelector("[data-wm-frame] [data-wm-decor='grid']");
    for (const el of [rail, grid]) {
      expect(el).not.toBeNull();
      expect(el?.getAttribute("aria-hidden")).toBe("true");
      expect(el?.className).toMatch(/pointer-events-none/);
    }
  });

  it("switches between three profiles: Personal, Work and Hub", () => {
    render(<WorkShell lane="hub" board={IDLE}><p>page</p></WorkShell>);
    const nav = screen.getAllByRole("navigation", { name: "Lane" })[0];
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Personal", "Work", "Hub"]);
    expect(within(nav).getByRole("link", { name: "Hub" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Hub" }).getAttribute("href")).toBe("/ops/work-mode?lane=hub");
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-lane")).toBe("hub");
  });

  it("marks the frame with its lane and whether an agent is running", () => {
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-lane")).toBe("work");
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-live")).toBe("true");
    cleanup();
    render(<WorkShell lane="personal" board={IDLE}><p>page</p></WorkShell>);
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-lane")).toBe("personal");
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-live")).toBe("false");
  });
});
