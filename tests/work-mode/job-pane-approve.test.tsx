// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
}) as Job;
const NOTE = "Approves the latest handoff and ends the Qualifier's run";

afterEach(cleanup);

async function pane(j: Job) {
  const { jobView } = await import("@/lib/ops/work-mode-board");
  const { JobPane } = await import("@/components/work-mode/job-pane");
  render(<JobPane initial={jobView(j)} />);
}

describe("v3.62 job pane Approve", () => {
  it("a qualifying job with a stored handoff shows Approve and the run note, no Reject", async () => {
    await pane(job({ state: "qualifying", handoff: "# H" }));
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it("awaiting approval shows Approve and Reject, no run note", async () => {
    await pane(job({ state: "awaiting_approval", handoff: "# H" }));
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
