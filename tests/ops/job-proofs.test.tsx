// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobProof } from "@ops-hub/client";

const proof = (over: Partial<JobProof>): JobProof => ({
  id: "p", job_id: "j1", step: "1", kind: "test-green", repo: "o/r", sha: "abcdef1234567890abcdef1234567890abcdef12",
  command: "npm test", exit_code: 0, excerpt: "ok", link: null, actor: "builder", created_at: "2026-12-19T10:00:00.000Z", ...over,
});
const PROOFS = [
  proof({ id: "a", kind: "test-red", exit_code: 1, excerpt: "1 failed" }),
  proof({ id: "b", kind: "test-green" }),
  proof({ id: "c", step: "done:1", kind: "ci", command: null, link: "https://github.com/o/r/actions/runs/7" }),
];

let urls: string[] = [];
const setHidden = (hidden: boolean) => Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
beforeEach(() => {
  urls = [];
  setHidden(false);
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(u);
    return Response.json({ proofs: PROOFS });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setHidden(false); });

describe("JobProofs", () => {
  it("groups proofs by step, marks a failed run and links the ci proof", async () => {
    const { JobProofs } = await import("@/components/ops/job-proofs");
    render(<JobProofs jobId="j1" activity="t1" />);
    const step1 = await screen.findByRole("region", { name: "Step 1" });
    expect(within(step1).getByText("test-red")).toBeTruthy();
    expect(within(step1).getByText("test-green")).toBeTruthy();
    expect(within(step1).getByText(/exit 1/).closest("li")?.textContent).toMatch(/failed/i);
    expect(within(step1).getAllByText("abcdef1").length).toBe(2);
    const done1 = screen.getByRole("region", { name: "Done when 1" });
    const link = within(done1).getByRole("link");
    expect(link.getAttribute("href")).toBe("https://github.com/o/r/actions/runs/7");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(urls).toEqual(["/api/ops/jobs/j1/proofs"]);
  });

  it("makes no fetch while the tab is hidden, and reads once it shows", async () => {
    setHidden(true);
    const { JobProofs } = await import("@/components/ops/job-proofs");
    render(<JobProofs jobId="j1" activity="t1" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toEqual([]);
    setHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(urls).toEqual(["/api/ops/jobs/j1/proofs"]));
  });

  it("reads again when the job's activity changes", async () => {
    const { JobProofs } = await import("@/components/ops/job-proofs");
    const { rerender } = render(<JobProofs jobId="j1" activity="t1" />);
    await waitFor(() => expect(urls).toHaveLength(1));
    rerender(<JobProofs jobId="j1" activity="t2" />);
    await waitFor(() => expect(urls).toHaveLength(2));
  });

  it("renders the claim proofs of the qa, review, answer and fix kinds with labels and their items", async () => {
    const items = (x: unknown) => JSON.stringify(x);
    const claims = [
      proof({ id: "q", step: "qa", kind: "qa", command: "npm test", exit_code: 0, excerpt: items([{ kind: "cmd", command: "npm test", exit: 0, excerpt: "42 passed" }]) }),
      proof({ id: "r", step: "review", kind: "review", command: null, exit_code: null, excerpt: items([{ kind: "ref", ref: "src/a.ts:12", excerpt: "guard added" }]) }),
      proof({ id: "s", step: "answer:q-7", kind: "answer", sha: null, command: null, exit_code: null, excerpt: items([{ kind: "link", url: "https://github.com/o/r/pull/12" }]) }),
      proof({ id: "f", step: "fix", kind: "fix", command: "bash scripts/verify.sh", exit_code: 0, excerpt: items([{ kind: "cmd", command: "bash scripts/verify.sh", exit: 0 }]) }),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ proofs: claims })));
    const { JobProofs } = await import("@/components/ops/job-proofs");
    render(<JobProofs jobId="j1" activity="t1" />);
    const qa = await screen.findByRole("region", { name: "QA Kevin verdict" });
    expect(within(qa).getByText("42 passed")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Review gate" })).getByText("src/a.ts:12")).toBeTruthy();
    const answer = screen.getByRole("region", { name: "BigBossSteven answer q-7" });
    expect(within(answer).getByRole("link", { name: "https://github.com/o/r/pull/12" }).getAttribute("target")).toBe("_blank");
    expect(within(screen.getByRole("region", { name: "Devops fix" })).getAllByText("bash scripts/verify.sh").length).toBeGreaterThan(0);
  });

  it("skips malformed claim items instead of crashing", async () => {
    const bad = JSON.stringify([null, 7, { kind: "metric", name: "m", before: { x: 1 } }, { kind: "ref", ref: "src/b.ts:3" }]);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ proofs: [proof({ id: "q", step: "qa", kind: "qa", excerpt: bad })] })));
    const { JobProofs } = await import("@/components/ops/job-proofs");
    render(<JobProofs jobId="j1" activity="t1" />);
    const qa = await screen.findByRole("region", { name: "QA Kevin verdict" });
    expect(within(qa).getByText("src/b.ts:3")).toBeTruthy();
  });
});
