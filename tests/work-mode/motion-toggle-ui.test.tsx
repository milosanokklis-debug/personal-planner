// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

const BOARD: LaneBoard = { lane: "work", repos: [{ repo: "acme/api", status: "running", openQuestions: 0, lastActivity: null, jobs: [] }], projects: [] };
const shell = () => render(<WorkShell lane="work" board={BOARD}><p>page</p></WorkShell>);
const frame = () => document.querySelector("[data-wm-frame]");
const motionSwitch = () => within(document.querySelector("aside") as HTMLElement).getByRole("switch", { name: "Motion" });
const reduceMotion = (reduce: boolean) =>
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({
    matches: reduce && q.includes("prefers-reduced-motion: reduce"), media: q, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the Work Mode motion toggle", () => {
  it("is on by default, and a click turns the frame's motion off and saves it", () => {
    reduceMotion(false);
    shell();
    expect(frame()?.getAttribute("data-wm-motion")).toBe("on");
    expect(motionSwitch().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(motionSwitch());
    expect(frame()?.getAttribute("data-wm-motion")).toBe("off");
    expect(motionSwitch().getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("wm-motion")).toBe("off");
  });

  it("restores the saved setting on the next render", () => {
    reduceMotion(false);
    shell();
    fireEvent.click(motionSwitch());
    cleanup();
    shell();
    expect(frame()?.getAttribute("data-wm-motion")).toBe("off");
    fireEvent.click(motionSwitch());
    cleanup();
    shell();
    expect(frame()?.getAttribute("data-wm-motion")).toBe("on");
  });

  it("defaults to off with prefers-reduced-motion: reduce", () => {
    reduceMotion(true);
    shell();
    expect(frame()?.getAttribute("data-wm-motion")).toBe("off");
    expect(motionSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("an explicit choice wins over reduced motion", () => {
    reduceMotion(true);
    localStorage.setItem("wm-motion", "on");
    shell();
    expect(frame()?.getAttribute("data-wm-motion")).toBe("on");
  });

  it("is in the phone drawer too", () => {
    reduceMotion(false);
    shell();
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    const drawer = screen.getByRole("dialog", { name: "Sidebar" });
    fireEvent.click(within(drawer).getByRole("switch", { name: "Motion" }));
    expect(frame()?.getAttribute("data-wm-motion")).toBe("off");
  });

  it("changes nothing else on the frame", () => {
    reduceMotion(false);
    shell();
    const before = frame()?.className;
    fireEvent.click(motionSwitch());
    expect(frame()?.className).toBe(before);
    expect(frame()?.getAttribute("data-wm-lane")).toBe("work");
  });
});
