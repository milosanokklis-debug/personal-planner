// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const EST = { bucket: "M", reason: "like a", basis_job_ids: [], low_confidence: false, min_minutes: 15, max_minutes: 30 };
const STARTED = { id: "p1", job_id: "j1", at: "2026-12-04T19:40:00.000Z", actor: "agent", text: "builder started on agent@zeepo", issue_url: null, pr_url: null, step: null, of: null };
const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [STARTED], ...over,
}) as Job;

afterEach(cleanup);

async function pane(j: Job) {
  const { jobView } = await import("@/lib/ops/work-mode-board");
  const { JobPane } = await import("@/components/work-mode/job-pane");
  render(<JobPane initial={jobView(j)} />);
}

describe("job pane ETA", () => {
  it("a building job with minutes shows the ETA in ET", async () => {
    await pane(job({ estimate: EST }));
    expect(screen.getByTestId("eta-j1").textContent).toBe("ETA ~2:55-3:10 PM ET");
  });

  it("a done job shows no ETA", async () => {
    await pane(job({ state: "done", estimate: EST }));
    expect(screen.queryByTestId("eta-j1")).toBeNull();
  });

  it("a job without an estimate says no estimate", async () => {
    await pane(job({ estimate: null }));
    expect(screen.getByTestId("eta-j1").textContent).toBe("no estimate");
  });
});
