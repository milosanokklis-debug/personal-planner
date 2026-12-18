// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import WorkError from "@/app/(work-mode)/ops/work-mode/error";
import DashboardLoading from "@/app/(work-mode)/ops/work-mode/loading";
import JobLoading from "@/app/(work-mode)/ops/work-mode/job/[id]/loading";
import ProjectLoading from "@/app/(work-mode)/ops/work-mode/project/[id]/loading";
import ConsoleLoading from "@/app/(work-mode)/ops/work-mode/console/loading";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("work-mode route boundaries", () => {
  it("error.tsx: a thrown error shows an alert whose Try again calls retry", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const retry = vi.fn();
    render(<WorkError error={new Error("boom")} retry={retry} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/went wrong/i);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalled();
  });

  it.each([
    ["dashboard", DashboardLoading, /Loading/],
    ["job", JobLoading, /Loading job/],
    ["project", ProjectLoading, /Loading project/],
    ["console", ConsoleLoading, /Loading console/],
  ])("%s loading.tsx renders a busy status", (_name, Loading, text) => {
    render(<Loading />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toMatch(text);
  });
});
