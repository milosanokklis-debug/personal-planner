// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ redirects: [] as string[], requireUser: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode",
  redirect: (url: string) => {
    h.redirects.push(url);
    throw new Error("REDIRECT:" + url);
  },
}));
vi.mock("@/lib/auth/session", () => ({ requireUser: h.requireUser }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  h.redirects.length = 0;
  h.requireUser.mockClear();
});

describe("planner shell with PLANNER_ENABLED off", () => {
  it("the (app) layout redirects to work mode before requireUser", async () => {
    vi.stubEnv("PLANNER_ENABLED", "");
    const { default: AppLayout } = await import("@/app/(app)/layout");
    await expect(AppLayout({ children: null })).rejects.toThrow("REDIRECT:/ops/work-mode");
    expect(h.redirects).toEqual(["/ops/work-mode"]);
    expect(h.requireUser).not.toHaveBeenCalled();
  });

  it("onboarding redirects to work mode when off, to the calendar when on", async () => {
    const { default: OnboardingPage } = await import("@/app/onboarding/page");
    vi.stubEnv("PLANNER_ENABLED", "");
    expect(() => OnboardingPage()).toThrow("REDIRECT:/ops/work-mode");
    vi.stubEnv("PLANNER_ENABLED", "1");
    expect(() => OnboardingPage()).toThrow("REDIRECT:/calendar");
  });

  it("navItems keeps only Work mode when off, and NAV_ITEMS when on", async () => {
    const { NAV_ITEMS, navItems } = await import("@/components/shell/nav-items");
    expect(navItems(false).map((i) => i.href)).toEqual(["/ops/work-mode"]);
    expect(navItems(true)).toEqual(NAV_ITEMS);
  });

  it("SidebarNav with the planner off shows no Calendar or To-do link", async () => {
    const { SidebarNav } = await import("@/components/shell/sidebar-nav");
    render(<SidebarNav plannerOn={false} />);
    expect(screen.queryByRole("link", { name: "Calendar" })).toBeNull();
    expect(screen.queryByRole("link", { name: "To-do" })).toBeNull();
    expect(screen.getByRole("link", { name: "Work mode" }).getAttribute("href")).toBe("/ops/work-mode");
  });

  it("the layout and onboarding are rendered per request, so a build without the flag does not bake in the redirect", async () => {
    expect((await import("@/app/(app)/layout")).dynamic).toBe("force-dynamic");
    expect((await import("@/app/onboarding/page")).dynamic).toBe("force-dynamic");
  });
});
