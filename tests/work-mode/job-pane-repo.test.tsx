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

afterEach(cleanup);

async function pane(j: Job) {
  const { jobView } = await import("@/lib/ops/work-mode-board");
  const { JobPane } = await import("@/components/work-mode/job-pane");
  render(<JobPane initial={jobView(j)} />);
}

describe("v3.58 job pane repo", () => {
  it.each([null, ""])("an unset repo (%j) shows the Qualifier label and no repo link", async (repo) => {
    await pane(job({ repo }));
    const label = screen.getByText("repo: to be picked by the Qualifier");
    expect(label.closest("a")).toBeNull();
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.includes("/repo/"))).toEqual([]);
  });

  it("a set repo still links to its repo page", async () => {
    await pane(job());
    expect(screen.getByRole("link", { name: "o/r" }).getAttribute("href")).toBe("/ops/work-mode/repo/o~r?lane=personal");
  });
});

describe("v3.67 requested agent", () => {
  it("shows the requested agent and puts it in the view", async () => {
    const { jobView } = await import("@/lib/ops/work-mode-board");
    expect(jobView(job({ requested_agent: "ui-tokens" })).requestedAgent).toBe("ui-tokens");
    await pane(job({ requested_agent: "ui-tokens" }));
    expect(screen.getByText(/Requested agent:/).textContent).toBe("Requested agent: ui-tokens");
  });

  it("a job without one shows no such line", async () => {
    await pane(job({ requested_agent: null }));
    expect(screen.queryByText(/Requested agent:/)).toBeNull();
  });
});
