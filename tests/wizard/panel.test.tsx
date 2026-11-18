// @vitest-environment jsdom
// Interfaces pinned (implementer follows):
//  AC-B: SetupWizard keeps each step's unsaved draft in panel state, so Back / a step tab and return restores it (the step forms must not lose edits on remount).
//  AC-C: while the wizard sheet is open (mobile) SetupWizard sets document.documentElement.dataset.wizardSheet = "open" (removed on collapse);
//        AssistantLauncher's "Open assistant" button then has the `inert` attribute (restored after collapse).
process.env.DATABASE_PATH = ":memory:";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SetupWizard } from "@/components/wizard/setup-wizard";
import { AssistantLauncher } from "@/components/assistant/assistant-launcher";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

const STATE = {
  currentStep: 4, status: "in_progress", stepsDone: [1, 2, 3], calendars: [],
  data: { essentials: { rules: [], events: [] }, mealsSleep: { sleep: null, routines: {} }, tasks: { blocks: [] }, obligations: { events: [] }, goals: { goals: [], freeFloorMin: 0 } },
  prefill: { sleep: null, routines: {}, goals: [], freeFloorMin: 0 },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => ({ ok: true, json: async () => (String(u).startsWith("/api/wizard") ? STATE : { accounts: [] }) })));
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(() => { cleanup(); delete document.documentElement.dataset.wizardSheet; vi.unstubAllGlobals(); });

describe("step drafts survive navigation (AC-B)", () => {
  it("AC-B unsaved title on obligations is still there after Back and returning", async () => {
    render(<SetupWizard />);
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: "Band practice" } });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Obligations/ }));
    expect((await screen.findByLabelText("Title") as HTMLInputElement).value).toBe("Band practice");
  });
});

describe("assistant launcher vs wizard sheet (AC-C)", () => {
  it("AC-C launcher is inert while the sheet is open and usable after collapse", async () => {
    render(<><SetupWizard /><AssistantLauncher /></>);
    await screen.findByLabelText("Title");
    const btn = screen.getByRole("button", { name: "Open assistant", hidden: true });
    await waitFor(() => expect(document.documentElement.dataset.wizardSheet).toBe("open"));
    await waitFor(() => expect(btn.hasAttribute("inert")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /Collapse setup/ }));
    await waitFor(() => expect(document.documentElement.dataset.wizardSheet).toBeUndefined());
    await waitFor(() => expect(btn.hasAttribute("inert")).toBe(false));
  });
});

describe("meal defaults", () => {
  it("a new user's meals start at different sensible times, not all at noon", async () => {
    const s = { ...STATE, currentStep: 2, stepsDone: [1], prefill: { ...STATE.prefill, sleep: { start: "23:00", end: "07:00", minHours: 7 } } };
    vi.stubGlobal("fetch", vi.fn(async (u: string) => ({ ok: true, json: async () => (String(u).startsWith("/api/wizard") ? s : { accounts: [] }) })));
    render(<SetupWizard />);
    await screen.findByText("Breakfast");
    const t = (m: string) => (document.getElementById(`wz-${m}-start`) as HTMLInputElement).value;
    expect([t("breakfast"), t("lunch"), t("dinner")]).toEqual(["08:00", "12:30", "18:30"]);
  });
});
