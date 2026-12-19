// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";
import type { BoardRepo } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

const EST = { bucket: "M", reason: "like a", basis_job_ids: ["a", "b", "c", "d"], low_confidence: false };
const job = (id: string, over: Record<string, unknown> = {}): Job => ({
  id, lane: "personal", repo: "o/r", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
}) as Job;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("estimate (hub v3.32)", () => {
  it("estimateOf reads the job's estimate, null when the hub sent none", async () => {
    const { estimateOf } = await import("@/lib/ops/estimate");
    expect(estimateOf(job("a", { estimate: EST }))).toEqual(EST);
    expect(estimateOf(job("b", { estimate: null }))).toBeNull();
    expect(estimateOf(job("c"))).toBeNull();
  });

  it("the jobs panel shows the bucket as a badge, and no badge without an estimate", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[job("e", { estimate: EST }), job("n")]} />);
    const badge = screen.getByTestId("estimate-e");
    expect(badge.textContent).toBe("M");
    expect(badge.getAttribute("title")).toBe("Estimate M · based on 4 jobs");
    expect(screen.queryByTestId("estimate-n")).toBeNull();
  });

  it("the repo pane and the job pane show the badge", async () => {
    const { buildBoard, jobView } = await import("@/lib/ops/work-mode-board");
    const board = buildBoard([job("e", { estimate: { ...EST, bucket: "XL" } }), job("n")], "personal", [], null);
    const repo: BoardRepo = board.repos[0];
    const { RepoPane } = await import("@/components/work-mode/repo-pane");
    render(<RepoPane lane="personal" repo={repo} />);
    expect(screen.getByTestId("estimate-e").textContent).toBe("XL");
    expect(screen.queryByTestId("estimate-n")).toBeNull();
    cleanup();
    const { JobPane } = await import("@/components/work-mode/job-pane");
    render(<JobPane initial={jobView(job("e", { estimate: { ...EST, low_confidence: true } }))} />);
    expect(screen.getByTestId("estimate-e").getAttribute("title")).toBe("Estimate M · based on 4 jobs · low confidence");
  });
});
