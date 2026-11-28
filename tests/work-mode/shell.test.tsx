// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ pathname: "/ops/work-mode" }));
vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "Milo", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "Milo", picture: null }),
}));

afterEach(cleanup);

describe("work mode entry and shell", () => {
  it("the main nav has Work mode right after Calendar, linking to /ops/work-mode", async () => {
    const { NAV_ITEMS } = await import("@/components/shell/nav-items");
    expect(NAV_ITEMS[1]).toMatchObject({ label: "Work mode", href: "/ops/work-mode" });
    const { SidebarNav } = await import("@/components/shell/sidebar-nav");
    render(<SidebarNav />);
    expect(screen.getByRole("link", { name: "Work mode" }).getAttribute("href")).toBe("/ops/work-mode");
  });

  it("the shell's top-left icon and the bottom link go back to /calendar", async () => {
    const { default: Layout } = await import("@/app/(work-mode)/ops/work-mode/layout");
    render(await Layout({ children: <p>centre</p> }));
    const back = screen.getAllByRole("link", { name: "Back to calendar" });
    expect(back.length).toBeGreaterThanOrEqual(2);
    for (const a of back) expect(a.getAttribute("href")).toBe("/calendar");
    expect(screen.getByText("centre")).toBeTruthy();
  });

  it("the work mode nav has grouped links and marks the dashboard current", async () => {
    const { WorkNav } = await import("@/components/work-mode/work-nav");
    render(<WorkNav user={{ email: "u1@x.test", name: "Milo" }} />);
    const nav = screen.getByRole("navigation", { name: "Work mode" });
    expect(within(nav).getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Projects" }).getAttribute("href")).toBe("/ops/work-mode/work");
    expect(within(nav).getByRole("link", { name: "Tasks" }).getAttribute("href")).toBe("/ops/work-mode/personal");
  });

  it("the overview page renders the header, title and sized skeletons", async () => {
    const { default: Page } = await import("@/app/(work-mode)/ops/work-mode/page");
    render(await Page());
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toContain("Dashboard");
    expect(screen.getByRole("heading", { level: 1, name: "Work mode" })).toBeTruthy();
    expect(screen.getByLabelText("Search projects and tasks")).toBeTruthy();
  });
});
