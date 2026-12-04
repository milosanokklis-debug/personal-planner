// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

// Blocked storage (Safari with cookies blocked, a sandboxed frame, a full quota) must not break Work Mode.
const BOARD: LaneBoard = { lane: "work", repos: [], projects: [] };
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the motion toggle with blocked storage", () => {
  it("renders, and the switch still turns motion off for this page", () => {
    const blocked = () => { throw new DOMException("The operation is insecure.", "SecurityError"); };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
    const frame = document.querySelector("[data-wm-frame]");
    expect(frame?.getAttribute("data-wm-motion")).toBe("on");
    fireEvent.click(within(document.querySelector("aside") as HTMLElement).getByRole("switch", { name: "Motion" }));
    expect(frame?.getAttribute("data-wm-motion")).toBe("off");
  });
});
