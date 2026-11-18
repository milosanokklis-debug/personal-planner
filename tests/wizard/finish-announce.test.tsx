// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SetupWizard } from "@/components/wizard/setup-wizard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

const STATE = {
  currentStep: 5, status: "in_progress", stepsDone: [1, 2, 3, 4], calendars: [],
  data: { essentials: { rules: [], events: [] }, mealsSleep: { sleep: null, routines: {} }, tasks: { blocks: [] }, obligations: { events: [] }, goals: { goals: [], freeFloorMin: 0 } },
  prefill: { sleep: null, routines: {}, goals: [], freeFloorMin: 0 },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: { method?: string }) => ({
    ok: true,
    json: async () => (String(u) === "/api/wizard" && !init?.method ? STATE : String(u).startsWith("/api/integrations") ? { accounts: [] } : {}),
  })));
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("completion is announced (AC-1)", () => {
  it("AC-1 after Finish a polite live region with the completion message stays in the document", async () => {
    render(<SetupWizard />);
    const finish = await screen.findByRole("button", { name: "Finish" });
    const polite = () => [...document.querySelectorAll('[aria-live="polite"], [role="status"]')];
    expect(polite().some((e) => /Setup complete/.test(e.textContent ?? ""))).toBe(false);
    fireEvent.click(finish);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/wizard/complete", expect.anything()));
    const msg = await waitFor(() => screen.getByText(/Setup complete/));
    expect(msg.closest('[aria-live="polite"], [role="status"]')).not.toBeNull();
  });
});
