// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Flag, FlagKind, Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/inbox", useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  requireApiUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const flag = (kind: FlagKind, over: Partial<Flag> = {}): Flag => ({ id: `f-${kind}`, job_id: "x", kind, reason: `${kind} reason`, set_by: "watchdog", set_at: "2026-11-25T02:00:00.000Z", cleared_at: null, cleared_by: null, ...over });
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id, lane: "personal", repo: "o/r", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
});
const owner = (id: string, text: string) => ({ id, job_id: "h", text, answer: null, asked_at: "2026-11-25T01:00:00.000Z", answered_at: null, audience: "owner" as const, answered_by: null });

beforeEach(() => Object.assign(process.env, ENV));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("boardJobs", () => {
  const jobs = [
    job("plain"),
    job("stalled", { flags: [flag("stalled")] }),
    job("help", { flags: [flag("helpmee")] }),
    job("cleared", { flags: [flag("helpmee", { cleared_at: "2026-11-25T03:00:00.000Z" })] }),
    job("work-devops", { lane: "work", flags: [flag("devops")] }),
  ];

  it("AC-5.1 keeps only jobs with that active flag; a cleared flag does not count", async () => {
    const { boardJobs } = await import("@/lib/ops/board");
    expect(boardJobs(jobs, "helpmee", null).map((j) => j.id)).toEqual(["help"]);
    expect(boardJobs(jobs, "stalled", null).map((j) => j.id)).toEqual(["stalled"]);
    expect(boardJobs(jobs, "devops", null).map((j) => j.id)).toEqual(["work-devops"]);
    expect(boardJobs(jobs, "question", null)).toEqual([]);
  });

  it("AC-5.1 applies the lane, and shows HELPMEE jobs first when there is no flag filter", async () => {
    const { boardJobs } = await import("@/lib/ops/board");
    expect(boardJobs(jobs, null, "work").map((j) => j.id)).toEqual(["work-devops"]);
    expect(boardJobs(jobs, null, null).map((j) => j.id)).toEqual(["help", "plain", "stalled", "cleared", "work-devops"]);
    expect(boardJobs(jobs, "devops", "personal")).toEqual([]);
  });
});

describe("JobsPanel board", () => {
  it("AC-5.1 has Stalled, Question, HELPMEE and Devops filters, with HELPMEE first", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[job("a"), job("b", { flags: [flag("helpmee")] }), job("c", { flags: [flag("stalled")] })]} />);
    const titles = () => screen.getAllByRole("link", { name: /^Job [abc]$/ }).map((l) => l.textContent);
    expect(titles()).toEqual(["Job b", "Job a", "Job c"]);
    for (const name of ["HELPMEE", "Question", "Stalled", "Devops"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stalled" }));
    expect(titles()).toEqual(["Job c"]);
  });

  it("shows the job statistics for the lane; the board filter does not change them", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(
      <JobsPanel
        lane="personal"
        now={Date.parse("2026-11-27T17:00:00Z")}
        initial={[
          job("d1", { flags: [flag("devops")] }),
          job("d2", { state: "review", flags: [flag("devops"), flag("helpmee")] }),
          job("x", { state: "done", pr_url: "https://github.com/o/r/pull/1", last_activity_at: "2026-11-26T15:00:00Z" }),
          job("y", { state: "failed", pr_url: "https://github.com/o/r/pull/2", last_activity_at: "2026-11-26T15:00:00Z" }),
          job("c", { flags: [flag("devops", { cleared_at: "2026-11-25T03:00:00.000Z" })] }),
          job("w", { lane: "work", flags: [flag("devops")] }),
        ]}
      />,
    );
    const strip = screen.getByRole("region", { name: "Job statistics" });
    const tile = (label: string) => within(strip).getByText(label, { selector: "dt" }).parentElement!;
    const check = () => {
      expect(within(tile("Devops")).getByText("2")).toBeTruthy();
      expect(within(tile("HELPMEE")).getByText("1")).toBeTruthy();
      expect(within(tile("PR pass rate")).getByText("50%")).toBeTruthy();
      expect(within(tile("Last 7 days")).getByText("1 done · 1 failed · 2 PRs")).toBeTruthy();
      const states = within(tile("Jobs per state")).getAllByRole("listitem").map((li) => li.textContent);
      expect(states).toEqual(["building2", "review1", "done1", "failed1"]);
    };
    check();
    fireEvent.click(screen.getByRole("button", { name: "Stalled" }));
    check();
  });
});

describe("inbox HELPMEE", () => {
  const helpJob = job("h", { title: "Spend money?", flags: [flag("helpmee", { job_id: "h", reason: "Steven cannot decide spending" })], questions: [owner("q1", "Buy the paid plan?")] });
  const stub = () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      calls.push({ url: String(u), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (String(u).startsWith("https://hub.test/v1/notifications")) return Response.json([]);
      if (String(u).startsWith("https://hub.test/v1/jobs")) return Response.json([job("other"), helpJob]);
      return Response.json({});
    }));
    return calls;
  };

  it("AC-5.2 the inbox page lists a HELPMEE job with its owner question and an answer box", async () => {
    stub();
    const { default: Page } = await import("@/app/(app)/ops/inbox/page");
    render(await Page());
    const section = screen.getByRole("region", { name: /helpmee/i });
    expect(within(section).getByText("Buy the paid plan?")).toBeTruthy();
    expect(within(section).getByText(/Steven cannot decide spending/)).toBeTruthy();
    expect(within(section).getByLabelText(/answer/i)).toBeTruthy();
    expect(within(section).queryByText("Job other")).toBeNull();
  });

  it("AC-5.3 sending the answer posts it to the answer route, which posts to the hub", async () => {
    const calls = stub();
    const { default: Page } = await import("@/app/(app)/ops/inbox/page");
    render(await Page());
    fireEvent.change(screen.getByLabelText(/answer/i), { target: { value: "No, stay on free" } });
    fireEvent.click(screen.getByRole("button", { name: /send answer/i }));
    await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/ops/questions/q1/answer", body: { answer: "No, stay on free" } }));
    // the route itself forwards to the hub
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    await POST(new Request("https://planner.example.com/api/ops/questions/q1/answer", { method: "POST", headers: { origin: "https://planner.example.com", "content-type": "application/json" }, body: JSON.stringify({ answer: "No" }) }), { params: Promise.resolve({ id: "q1" }) });
    expect(calls.at(-1)).toEqual({ url: "https://hub.test/v1/questions/q1/answer", body: { answer: "No" } });
  });
});
