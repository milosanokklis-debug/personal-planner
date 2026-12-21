// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

const BOARD: LaneBoard = {
  lane: "work",
  repos: [],
  projects: [
    { id: "proj-2", title: "Billing", state: "active", drive: "plan", label: null, done: 1, total: 3, unit: "sections" },
    { id: "proj-1", title: "Search", state: "planning", drive: "auto", label: null, done: 0, total: 2, unit: "sections" },
  ],
};
const aside = () => within(document.querySelector("aside") as HTMLElement);
afterEach(() => {
  cleanup();
  document.cookie = "wm_sidebar=; path=/; max-age=0";
});

describe("sidebar Projects | Jobs", () => {
  it("step 4: lists each project with its state and done/total, linking to its page", () => {
    render(<WorkShell lane="work" board={BOARD} sidebarView="projects"><p>page</p></WorkShell>);
    const nav = within(aside().getByRole("navigation", { name: "Projects" }));
    const billing = nav.getByRole("link", { name: /Billing/ });
    expect(billing.getAttribute("href")).toBe("/ops/work-mode/project/proj-2");
    expect(billing.textContent).toContain("active");
    expect(billing.textContent).toContain("1/3");
    const search = nav.getByRole("link", { name: /Search/ });
    expect(search.getAttribute("href")).toBe("/ops/work-mode/project/proj-1");
    expect(search.textContent).toContain("planning");
    expect(search.textContent).toContain("0/2");
  });

  it("step 4: the switch offers Projects and Jobs (no Repos) and remembers the choice", () => {
    render(<WorkShell lane="work" board={BOARD} sidebarView="jobs"><p>page</p></WorkShell>);
    const group = within(aside().getByRole("group", { name: "Sidebar view" }));
    expect(group.queryByRole("button", { name: "Repos" })).toBeNull();
    fireEvent.click(group.getByRole("button", { name: "Projects" }));
    expect(group.getByRole("button", { name: "Projects" }).getAttribute("aria-pressed")).toBe("true");
    expect(document.cookie).toContain("wm_sidebar=projects");
    expect(aside().getByRole("navigation", { name: "Projects" })).toBeTruthy();
  });

  it("step 4: marks the open project and shows an empty text", () => {
    render(<WorkShell lane="work" board={BOARD} sidebarView="projects" activeProject="proj-1"><p>page</p></WorkShell>);
    expect(aside().getByRole("link", { name: /Search/ }).getAttribute("aria-current")).toBe("page");
    cleanup();
    render(<WorkShell lane="work" board={{ ...BOARD, projects: [] }} sidebarView="projects"><p>page</p></WorkShell>);
    expect(aside().getByText("No projects in this lane yet.")).toBeTruthy();
  });

  it("step 4: a long project title wraps instead of being cut", () => {
    const title = "Move every invoice, credit note and refund to the new billing provider, with webhooks, retries and a usage page" + "x".repeat(9);
    expect(title).toHaveLength(120);
    render(<WorkShell lane="work" board={{ ...BOARD, projects: [{ ...BOARD.projects[0], title }] }} sidebarView="projects"><p>page</p></WorkShell>);
    const span = document.querySelector(`aside span[title="${title}"]`) as HTMLElement;
    expect(span.className).not.toMatch(/\btruncate\b/);
    expect(span.className).toMatch(/break-words|\[overflow-wrap:anywhere\]/);
  });
});
