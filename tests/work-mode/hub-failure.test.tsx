// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async (orig) => ({
  ...(await orig<typeof import("next/navigation")>()),
  usePathname: () => "/ops/work-mode",
  useRouter: () => nav,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "owner", email: "x@x.test", name: null, picture: null }) }));
vi.mock("@/lib/ops/work-mode-page", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/work-mode-page")>()),
  pageLane: async () => "work",
  pageSidebarView: async () => "projects",
  sidebarBoard: async () => ({ board: { lane: "work", repos: [], projects: [] } }),
}));

import { HubFailure } from "@/components/work-mode/controls";
import { FAILURE_TEXT } from "@/lib/ops/work-mode-page";
import JobPage from "@/app/(work-mode)/ops/work-mode/job/[id]/page";
import ProjectPage from "@/app/(work-mode)/ops/work-mode/project/[id]/page";

const HUB_ENV = ["OPS_HUB_URL", "OPS_HUB_ACCESS_CLIENT_ID", "OPS_HUB_ACCESS_CLIENT_SECRET"];
beforeEach(() => {
  nav.refresh.mockClear();
  for (const k of HUB_ENV) delete process.env[k];
});
afterEach(cleanup);

const props = { params: Promise.resolve({ id: "j1" }), searchParams: Promise.resolve({ lane: "work" }) };

describe("HubFailure", () => {
  it("renders the failure text in an alert whose Retry refreshes the route", () => {
    render(<HubFailure text={FAILURE_TEXT.unavailable} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("The hub is unavailable.");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(nav.refresh).toHaveBeenCalledOnce();
  });

  it("calls onRetry instead when given", () => {
    const onRetry = vi.fn();
    render(<HubFailure text="x" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe("pages on a hub failure", () => {
  it.each([["job", JobPage], ["project", ProjectPage]])("the %s page shows the failure panel with Retry", async (_n, Page) => {
    render(await Page(props));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(FAILURE_TEXT.not_configured);
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(nav.refresh).toHaveBeenCalledOnce();
  });
});
