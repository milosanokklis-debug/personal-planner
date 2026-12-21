// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { ProjectsPane } from "@/components/work-mode/projects-pane";

const summary = (id: string, title: string, state: ProjectSummary["state"], counts: Partial<ProjectSummary["sections"]> = {}): ProjectSummary => ({
  id, lane: "work", title, state, drive: "plan", doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0,
  sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0, ...counts },
});
const BILLING = summary("p-act", "Payments", "active", { total: 5, done: 2, active: 1, ready: 2 });
const DATA = {
  lane: "work" as const,
  projects: [
    summary("p-paused", "Paused one", "paused"), summary("p-done", "Shipped", "done"), BILLING,
    summary("p-arch", "Old", "archived"), summary("p-plan", "Planned", "planning", { total: 2, ready: 2 }),
  ],
  cap: 50,
  share: { pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%", until: null },
  subjobs: {}, next: { "p-act": "Billing API" }, running: { "p-act": 1 },
};
let calls: { url: string; body: unknown }[] = [];

beforeEach(() => {
  calls = [];
  nav.push.mockReset();
  nav.refresh.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json({ ok: true });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openList = () => within(screen.getByRole("list", { name: "Projects in the work lane" }));

describe("Projects list rows you can scan and act on", () => {
  it("an active row shows a progress bar, done count, running count, next step and a one-click Pause", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    const row = within(openList().getAllByRole("listitem")[0]);
    expect(row.getByRole("img", { name: /^Sections of Payments: Done 2, Running 1, To do 2/ })).toBeTruthy();
    expect(row.getByText("2/5 sections done")).toBeTruthy();
    expect(row.getByText("1 running")).toBeTruthy();
    expect(row.getByText("Next: Billing API")).toBeTruthy();
    const pause = row.getByRole("button", { name: "Pause Payments" });
    expect(pause.closest("a")).toBeNull();
    fireEvent.click(pause);
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/projects/p-act/state", body: { state: "paused" } }]));
    expect(nav.push).not.toHaveBeenCalled();
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
  });

  it("a planning row starts with one click; a paused row resumes", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Start Planned" }));
    await waitFor(() => expect(calls[0]).toEqual({ url: "/api/ops/projects/p-plan/start", body: {} }));
    fireEvent.click(screen.getByRole("button", { name: "Resume Paused one" }));
    await waitFor(() => expect(calls[1]).toEqual({ url: "/api/ops/projects/p-paused/state", body: { state: "active" } }));
  });

  it("open projects are ordered active, planning, paused; finished ones sit under a closed Finished (n)", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    expect(openList().getAllByRole("link").map((a) => a.textContent)).toEqual([
      expect.stringContaining("Payments"), expect.stringContaining("Planned"), expect.stringContaining("Paused one"),
    ]);
    const finished = screen.getByText("Finished (2)").closest("details")!;
    expect(finished.open).toBe(false);
    expect(within(finished).getByRole("link", { name: /Shipped/ })).toBeTruthy();
    expect(within(finished).getByRole("link", { name: /Old/ })).toBeTruthy();
  });

  it("over the cap the header says projects are on hold; the cap field comes after the list", () => {
    render(<ProjectsPane initial={{ ...DATA, share: { ...DATA.share, pct: 62, over: true, until: 1_798_120_800 } }} labels={null} />);
    expect(screen.getByText("Projects on hold").closest("header")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Projects in the work lane" });
    const cap = screen.getByLabelText(/Usage cap/);
    expect(list.compareDocumentPosition(cap) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("under the cap the header has no hold chip", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    expect(screen.queryByText("Projects on hold")).toBeNull();
  });
});
