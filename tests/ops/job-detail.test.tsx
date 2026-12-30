// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs/j1", useRouter: () => ({ refresh: () => {} }) }));

const job = (over: Partial<Job>): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Add dark mode", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
});
const q = (over: object) => ({ id: "q1", job_id: "j1", text: "Which theme library?", answer: null, asked_at: "2026-11-25T01:00:00.000Z", answered_at: null, audience: "owner" as const, answered_by: null, ...over });

let calls: { url: string; body: unknown }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("JobDetail", () => {
  it("AC-4.1 shows each progress entry with step x of y and its issue and PR links, plus flags", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({
      state: "building",
      flags: [{ id: "f1", job_id: "j1", kind: "helpmee", reason: "needs a decision", set_by: "steven", set_at: "2026-11-25T02:00:00.000Z", cleared_at: null, cleared_by: null }],
      progress: [{ id: "p1", job_id: "j1", at: "2026-11-25T03:00:00.000Z", actor: "builder", text: "Wrote the tests", issue_url: "https://github.com/o/r/issues/4", pr_url: "https://github.com/o/r/pull/5", step: 2, of: 5 }],
    })} />);
    expect(screen.getByText("building")).toBeTruthy();
    expect(screen.getByText(/step 2 of 5/i)).toBeTruthy();
    expect(screen.getByText("Wrote the tests")).toBeTruthy();
    expect(screen.getByRole("link", { name: /issue/i }).getAttribute("href")).toBe("https://github.com/o/r/issues/4");
    expect(screen.getByRole("link", { name: /^pr$/i }).getAttribute("href")).toBe("https://github.com/o/r/pull/5");
    expect(screen.getByText(/helpmee/i)).toBeTruthy();
    expect(screen.getByText(/needs a decision/)).toBeTruthy();
  });

  it("AC-4.2 an open owner question has an answer box and Read aloud; answered ones say who answered", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({
      state: "needs_answers",
      questions: [q({}), q({ id: "q2", text: "Which repo?", answer: "personal-planner", answered_by: "steven", audience: "steven" })],
    })} />);
    const open = screen.getByText("Which theme library?").closest("div")!.parentElement as HTMLElement;
    expect(within(open).getByRole("button", { name: /read aloud/i })).toBeTruthy();
    fireEvent.change(within(open).getByLabelText(/answer/i), { target: { value: "next-themes" } });
    fireEvent.click(within(open).getByRole("button", { name: /send answer/i }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/questions/q1/answer", body: { answer: "next-themes" } }]));
    expect(screen.getByText("personal-planner")).toBeTruthy();
    expect(screen.getByText(/answered by steven/i)).toBeTruthy();
  });

  it("v3.62 a qualifying or needs_answers job with a stored handoff shows Approve, no Reject, and the run note", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    for (const state of ["qualifying", "needs_answers"] as const) {
      render(<JobDetail job={job({ state, brief: "B", handoff: "H", agent: "ops-builder", tier: "opus", reasoning: "R" })} />);
      expect(screen.queryByRole("button", { name: /^reject$/i }), state).toBeNull();
      expect(screen.getByText("Approves the latest handoff and ends the Qualifier's run")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
      await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/jobs/j1/approve", body: {} }]));
      calls = [];
      cleanup();
    }
  });

  it("v3.62 a qualifying job with no handoff has no Approve; awaiting approval has no run note", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ state: "qualifying", handoff: null })} />);
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull();
    cleanup();
    render(<JobDetail job={job({ state: "awaiting_approval", brief: "B", handoff: "H", agent: "ops-builder", tier: "opus", reasoning: "R" })} />);
    expect(screen.queryByText("Approves the latest handoff and ends the Qualifier's run")).toBeNull();
  });

  it("AC-4.3 awaiting approval shows brief, handoff, agent, tier, reasoning, and Approve and Reject with a note", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({
      state: "awaiting_approval", brief: "Add a dark mode toggle.", handoff: "# Handoff\nFull plan here", agent: "builder", tier: "sonnet", reasoning: "Small change in one module",
    })} />);
    expect(screen.getByText("Add a dark mode toggle.")).toBeTruthy();
    expect(screen.getByText(/Full plan here/)).toBeTruthy();
    expect(screen.getByText(/builder/)).toBeTruthy();
    expect(screen.getByText(/sonnet/)).toBeTruthy();
    expect(screen.getByText(/Small change in one module/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /read aloud/i }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/jobs/j1/approve", body: {} }]));
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: "too big" } });
    fireEvent.click(screen.getByRole("button", { name: /^reject$/i }));
    await waitFor(() => expect(calls[1]).toEqual({ url: "/api/ops/jobs/j1/reject", body: { note: "too big" } }));
  });

  it.each(["building", "done"] as const)("a %s job shows its handoff as markdown with the Updated line", async (state) => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ state, handoff: "# H1\n\nbody", handoff_at: "2026-12-12T15:00:00.000Z" })} />);
    const section = screen.getByRole("region", { name: "Handoff" });
    expect(within(section).getByRole("heading", { name: "H1" })).toBeTruthy();
    expect(within(section).queryByText(/^# H1/)).toBeNull();
    expect(within(section).getByText(/^Updated /)).toBeTruthy();
  });

  it("a draft job shows no handoff", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ state: "draft", handoff: null })} />);
    expect(screen.queryByRole("region", { name: "Handoff" })).toBeNull();
  });

  it("AC-4.3 Reject without a note sends nothing", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ state: "awaiting_approval", brief: "B", handoff: "H", agent: "builder", tier: "opus", reasoning: "R" })} />);
    fireEvent.click(screen.getByRole("button", { name: /^reject$/i }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("AC-4.4 a draft has a Submit button that calls the submit route", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ state: "draft" })} />);
    fireEvent.click(screen.getByRole("button", { name: /submit to qualifier/i }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/jobs/j1/submit", body: {} }]));
  });
});

describe("CodingForm", () => {
  it("AC-4.5 posts lane, repo, title, description and one idempotency key, kept for a retry", async () => {
    const { CodingForm } = await import("@/components/ops/coding-form");
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      calls.push({ url: u, body: JSON.parse(String(init?.body)) });
      return calls.length === 1 ? Response.json({ error: "hub_unavailable" }, { status: 503 }) : Response.json({ id: "j9" }, { status: 201 });
    }));
    render(<CodingForm />);
    fireEvent.change(screen.getByLabelText(/lane/i), { target: { value: "work" } });
    fireEvent.change(screen.getByLabelText(/repo/i), { target: { value: "o/r" } });
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "Fix it" } });
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: "Fix the bug" } });
    fireEvent.click(screen.getByRole("button", { name: /create task/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe("/api/ops/coding");
    expect(calls[0].body).toMatchObject({ lane: "work", repo: "o/r", title: "Fix it", description: "Fix the bug" });
    expect(typeof (calls[0].body as { idempotency_key: string }).idempotency_key).toBe("string");
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /create task/i }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect((calls[1].body as { idempotency_key: string }).idempotency_key).toBe((calls[0].body as { idempotency_key: string }).idempotency_key);
  });

  it("posts without a repo when it is left empty (the Qualifier picks it)", async () => {
    const { CodingForm } = await import("@/components/ops/coding-form");
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      calls.push({ url: u, body: JSON.parse(String(init?.body)) });
      return Response.json({ id: "j9" }, { status: 201 });
    }));
    render(<CodingForm />);
    expect((screen.getByLabelText(/repo/i) as HTMLInputElement).required).toBe(false);
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "Fix it" } });
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: "Fix the bug" } });
    fireEvent.click(screen.getByRole("button", { name: /create task/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).not.toHaveProperty("repo");
  });
});

describe("JobDetail estimate (hub v3.32)", () => {
  it("shows an Estimate row with the bucket, its basis and the reason; low confidence when marked; none without one", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    const estimate = { bucket: "M", basis_job_ids: ["a", "b", "c", "d"], reason: "like a", low_confidence: false };
    for (const state of ["building", "awaiting_approval"] as const) {
      render(<JobDetail job={job({ state, brief: "B", agent: "ops-builder", tier: "opus", reasoning: "R", estimate } as Partial<Job>)} />);
      const row = screen.getByText("Estimate").nextElementSibling as HTMLElement;
      expect(row.textContent).toContain("M · based on 4 jobs");
      expect(row.textContent).toContain("like a");
      expect(row.textContent).not.toContain("low confidence");
      cleanup();
    }
    render(<JobDetail job={job({ state: "done", estimate: { ...estimate, low_confidence: true } } as Partial<Job>)} />);
    expect((screen.getByText("Estimate").nextElementSibling as HTMLElement).textContent).toContain("low confidence");
    cleanup();
    render(<JobDetail job={job({ state: "awaiting_approval", brief: "B", agent: "ops-builder", tier: "opus", reasoning: "R" })} />);
    expect(screen.queryByText("Estimate")).toBeNull();
  });

  it("the job shows its ETA in New York time with or without an estimate, none when done", async () => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    const estimate = { bucket: "M", basis_job_ids: [], reason: "like a", low_confidence: false, min_minutes: 15, max_minutes: 30 };
    const eta = { kind: "clock", runs: [{ start: Date.now(), span: { lo: 0, hi: 60 } }], rest: { lo: 0, hi: 0 }, rough: false, basis: "sized at 15-30 min" };
    const row = () => (screen.getByText("ETA").nextElementSibling as HTMLElement).textContent;
    render(<JobDetail job={job({ state: "building", estimate, eta } as Partial<Job>)} />);
    expect(row()).toMatch(/^ETA ~.+ E[SD]T · sized at 15-30 min$/);
    expect(screen.getByText("Estimate")).toBeTruthy();
    cleanup();
    render(<JobDetail job={job({ state: "done", estimate, eta: null } as Partial<Job>)} />);
    expect(screen.queryByText("ETA")).toBeNull();
    cleanup();
    render(<JobDetail job={job({ state: "building", eta: { kind: "none", text: "No ETA yet · not sized, no history" } } as Partial<Job>)} />);
    expect(row()).toBe("No ETA yet · not sized, no history");
  });
});

describe("v3.58 JobDetail without a repo", () => {
  it.each([null, ""])("repo %j shows the Qualifier label", async (repo) => {
    const { JobDetail } = await import("@/components/ops/job-detail");
    render(<JobDetail job={job({ repo })} />);
    expect(screen.getByText("personal · repo: to be picked by the Qualifier")).toBeTruthy();
  });
});
