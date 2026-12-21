// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

const BOARD: LaneBoard = { lane: "work", repos: [], projects: [{ id: "proj-2", title: "Billing", state: "active", drive: "plan", label: null, done: 1, total: 3, unit: "sections" }] };
const shell = () => render(<WorkShell lane="work" board={BOARD} sidebarView="projects"><p>page</p></WorkShell>);
const aside = () => document.querySelector("aside") as HTMLElement;
const handle = () => within(aside()).getByRole("separator", { name: "Resize sidebar" });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("desktop sidebar resize and collapse (step 5)", () => {
  it("the handle is a keyboard separator: 320 by default, ArrowRight adds 16 and is stored, clamped at 560", () => {
    shell();
    const sep = handle();
    expect(sep.getAttribute("aria-orientation")).toBe("vertical");
    expect([sep.getAttribute("aria-valuemin"), sep.getAttribute("aria-valuemax"), sep.getAttribute("aria-valuenow")]).toEqual(["240", "560", "320"]);
    expect(aside().style.width).toBe("320px");
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(sep.getAttribute("aria-valuenow")).toBe("336");
    expect(aside().style.width).toBe("336px");
    expect(localStorage.getItem("wm-sidebar-w")).toBe("336");
    fireEvent.keyDown(sep, { key: "ArrowLeft" });
    expect(sep.getAttribute("aria-valuenow")).toBe("320");
    cleanup();
    localStorage.setItem("wm-sidebar-w", "550");
    shell();
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    expect(handle().getAttribute("aria-valuenow")).toBe("560");
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    expect(handle().getAttribute("aria-valuenow")).toBe("560");
  });

  it("review: an empty or broken stored width reads as the 320 default", () => {
    localStorage.setItem("wm-sidebar-w", "");
    shell();
    expect(handle().getAttribute("aria-valuenow")).toBe("320");
    cleanup();
    localStorage.setItem("wm-sidebar-w", "wide");
    shell();
    expect(handle().getAttribute("aria-valuenow")).toBe("320");
  });

  it("a double click resets the width to 320", () => {
    localStorage.setItem("wm-sidebar-w", "480");
    shell();
    expect(handle().getAttribute("aria-valuenow")).toBe("480");
    fireEvent.doubleClick(handle());
    expect(handle().getAttribute("aria-valuenow")).toBe("320");
  });

  it("Collapse sidebar keeps the rail, hides the list and is stored; Expand sidebar brings it back", () => {
    shell();
    const collapse = within(aside()).getByRole("button", { name: "Collapse sidebar" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapse);
    expect(within(aside()).queryByRole("navigation", { name: "Projects" })).toBeNull();
    expect(within(aside()).getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(within(aside()).queryByRole("separator")).toBeNull();
    expect(localStorage.getItem("wm-sidebar-collapsed")).toBe("true");
    const expand = within(aside()).getByRole("button", { name: "Expand sidebar" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(within(aside()).getByRole("navigation", { name: "Projects" })).toBeTruthy();
  });

  it("the phone drawer has no handle and no collapse button", () => {
    shell();
    fireEvent.click(document.querySelector("button[aria-label='Open sidebar']")!);
    const dialog = within(document.querySelector("[role=dialog]") as HTMLElement);
    expect(dialog.queryByRole("separator")).toBeNull();
    expect(dialog.queryByRole("button", { name: /Collapse sidebar|Expand sidebar/ })).toBeNull();
  });
});
