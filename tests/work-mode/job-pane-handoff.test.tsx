// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const AT = "2026-12-12T15:00:00.000Z";
const HANDOFF = "# Plan\n\n- step one";
const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [],
  handoff: HANDOFF, handoff_at: AT, ...over,
}) as Job;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function pane(j: Job) {
  const { jobView } = await import("@/lib/ops/work-mode-board");
  const { JobPane } = await import("@/components/work-mode/job-pane");
  render(<JobPane initial={jobView(j)} />);
  return jobView;
}

describe("job pane handoff", () => {
  it.each(["awaiting_approval", "building", "done"])("a %s job shows its handoff as markdown with the Updated line", async (state) => {
    await pane(job({ state }));
    expect(screen.getByRole("heading", { name: "Handoff" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Plan" })).toBeTruthy();
    expect(screen.getByText("step one").tagName).toBe("LI");
    expect(screen.queryByText(/^# Plan/)).toBeNull();
    expect(screen.getByText("Updated Dec 12, 10:00 AM")).toBeTruthy();
  });

  it("in awaiting_approval the handoff comes before the Approve button", async () => {
    await pane(job({ state: "awaiting_approval" }));
    const plan = screen.getByRole("heading", { name: "Plan" });
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(plan.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a draft shows No handoff yet.", async () => {
    await pane(job({ state: "draft", handoff: null, handoff_at: null }));
    expect(screen.getByText("No handoff yet.")).toBeTruthy();
    expect(screen.queryByText(/^Updated/)).toBeNull();
  });

  it("while qualifying with a handoff it says the Qualifier is revising it", async () => {
    await pane(job({ state: "qualifying" }));
    expect(screen.getByText("The Qualifier is revising this handoff; this is the last stored version.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Plan" })).toBeTruthy();
  });

  it("a poll that brings a revised handoff replaces the old one", async () => {
    vi.useFakeTimers();
    const jobView = await pane(job({ state: "awaiting_approval" }));
    const revised = jobView(job({ state: "awaiting_approval", handoff: "# Revised", handoff_at: "2026-12-12T16:30:00.000Z" }));
    const fetchMock = vi.fn(async () => Response.json(revised));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchMock).toHaveBeenCalledWith("/api/ops/console/jobs/j1");
    expect(screen.getByRole("heading", { name: "Revised" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Plan" })).toBeNull();
    expect(screen.getByText("Updated Dec 12, 11:30 AM")).toBeTruthy();
  });
});
