// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";
import type { InfraEstimate, InfraReview } from "@/lib/ops/infra";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
const h = vi.hoisted(() => ({
  user: { id: "u1", email: "u1@x.test", name: null, picture: null } as null | { id: string; email: string; name: string | null; picture: string | null },
  send: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown, send: unknown) => Promise<unknown>) => ({ ok: true, value: await fn({}, h.send) }),
  hubFailureResponse: () => Response.json({ error: "hub" }, { status: 502 }),
}));

import { InfraTable } from "@/components/work-mode/infra-table";
import { JobPane } from "@/components/work-mode/job-pane";
import { JobDetail } from "@/components/ops/job-detail";
import { jobView } from "@/lib/ops/work-mode-board";

const CAPS = { cost_usd_month: 25, grafana_free: { active_series: 10000, logs_gb_month: 50, traces_gb_month: 50 }, grafana_baseline: { active_series: 0, logs_gb_month: 0, traces_gb_month: 0 } };
const NUMS = { cost_usd_month: 10, grafana_queries_day: 100, grafana_active_series: 500, grafana_logs_gb_month: 1, grafana_traces_gb_month: 0.5, storage_mb_month: 20, latency_ms_p95: 0 };
const BASIS = { cost: "one worker", grafana: "one dashboard", storage: "a row per job", latency: "None expected: no request path" };
const OWNER = { by: "person:owner@x", source: "owner" as const, at: "2026-12-01T00:00:00Z" };
const est = (over: Partial<InfraEstimate> = {}): InfraEstimate => ({ ...NUMS, basis: BASIS, caps: CAPS, grafana_others: { active_series: 0, logs_gb_month: 0, traces_gb_month: 0 }, approval: null, ...over });
const rev = (final: Partial<typeof NUMS> = {}, over: Partial<InfraReview> = {}): InfraReview => ({
  reviewer: "qa-kevin", sha: "a".repeat(40), pr: "https://github.com/o/r/pull/1", final: { ...NUMS, ...final }, basis: BASIS, agree: true, verdict: "PASS", approval: null, ...over,
});
const row = (name: string) => screen.getByRole("row", { name: new RegExp(`^${name}`) });

afterEach(() => cleanup());

describe("InfraTable (hub v3.60)", () => {
  it("AC-8 renders nothing when the job has no estimate and no review", () => {
    const { container } = render(<InfraTable estimate={null} review={null} canApprove onApprove={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("AC-8 four rows within, the cost cap and the combined Grafana total against the free plan", () => {
    render(<InfraTable estimate={est()} review={null} canApprove onApprove={vi.fn()} />);
    expect(screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0]?.textContent ?? r.textContent))
      .toEqual(["Cost", "Grafana", "Storage", "Latency"]);
    for (const n of ["Cost", "Grafana", "Storage", "Latency"]) expect(within(row(n)).getByText("within")).toBeTruthy();
    expect(screen.getByText(/Cost cap: \$25\/month/)).toBeTruthy();
    expect(screen.getByText(/500 \/ 10000 series/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve cost" })).toBeNull();
  });

  it("AC-8 cost over the cap without approval is red 'needs approval' and Approve cost calls the owner route", () => {
    const onApprove = vi.fn();
    render(<InfraTable estimate={est({ cost_usd_month: 30 })} review={null} canApprove onApprove={onApprove} />);
    const cell = within(row("Cost")).getByText("needs approval");
    expect(cell.className).toMatch(/text-wm-red/);
    fireEvent.click(screen.getByRole("button", { name: "Approve cost" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it("AC-8 an owner-approved estimate of 35 shows a final 33 as approved, a final 40 as needing approval", () => {
    render(<InfraTable estimate={est({ cost_usd_month: 35, approval: OWNER })} review={rev({ cost_usd_month: 33 })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Cost")).getByText("approved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve cost" })).toBeNull();
    cleanup();
    render(<InfraTable estimate={est({ cost_usd_month: 35, approval: OWNER })} review={rev({ cost_usd_month: 40 })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Cost")).getByText("needs approval")).toBeTruthy();
  });

  it("AC-8 a final number over its estimate is over; with an approval on the review, approved", () => {
    render(<InfraTable estimate={est()} review={rev({ storage_mb_month: 40 })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Storage")).getByText("over")).toBeTruthy();
    expect(within(row("Storage")).getByText("40")).toBeTruthy();
    cleanup();
    render(<InfraTable estimate={est()} review={rev({ storage_mb_month: 40 }, { approval: OWNER })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Storage")).getByText("approved")).toBeTruthy();
  });

  it("AC-8 a task approval covers cost only: storage over stays over", () => {
    const TASK = { by: "device:pc", source: "task" as const, quote: "owner approves 35", at: "2026-12-01T00:00:00Z" };
    render(<InfraTable estimate={est()} review={rev({ cost_usd_month: 30, storage_mb_month: 40 }, { approval: TASK })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Storage")).getByText("over")).toBeTruthy();
    expect(within(row("Cost")).getByText("approved")).toBeTruthy();
  });

  it("AC-8 Grafana over the free plan with the other jobs cannot be approved", () => {
    render(<InfraTable estimate={est({ approval: OWNER })} review={rev({}, { grafana_others: { active_series: 9600, logs_gb_month: 0, traces_gb_month: 0 }, approval: OWNER })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Grafana")).getByText("over free plan (cannot be approved)")).toBeTruthy();
    expect(screen.getByText(/10100 \/ 10000 series/)).toBeTruthy();
  });

  it("AC-8 an overrun of the estimate under the 25 cap (cost 20 against 10, or storage) offers Approve cost too", () => {
    const onApprove = vi.fn();
    render(<InfraTable estimate={est()} review={rev({ cost_usd_month: 20 })} canApprove onApprove={onApprove} />);
    expect(within(row("Cost")).getByText("over")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve cost" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    cleanup();
    render(<InfraTable estimate={est()} review={rev({ storage_mb_month: 40 })} canApprove onApprove={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Approve cost" })).toBeTruthy();
    cleanup();
    render(<InfraTable estimate={est()} review={rev({ storage_mb_month: 40 }, { approval: OWNER })} canApprove onApprove={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Approve cost" })).toBeNull();
  });

  it("AC-8 a Grafana block never shows Approve cost, even with cost over 25 unapproved", () => {
    render(<InfraTable estimate={est({ cost_usd_month: 30, grafana_others: { active_series: 9600, logs_gb_month: 0, traces_gb_month: 0 } })} review={null} canApprove onApprove={vi.fn()} />);
    expect(within(row("Grafana")).getByText("over free plan (cannot be approved)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve cost" })).toBeNull();
  });

  it("AC-8 each row shows its basis, Kevin's when he has reviewed", () => {
    render(<InfraTable estimate={est()} review={null} canApprove onApprove={vi.fn()} />);
    expect(within(row("Cost")).getByText("one worker")).toBeTruthy();
    expect(within(row("Latency")).getByText("None expected: no request path")).toBeTruthy();
    cleanup();
    render(<InfraTable estimate={est()} review={rev({}, { basis: { ...BASIS, storage: "two rows per job" } })} canApprove onApprove={vi.fn()} />);
    expect(within(row("Storage")).getByText("two rows per job")).toBeTruthy();
  });

  it("AC-8 no Approve cost button when the job state does not allow it", () => {
    render(<InfraTable estimate={est({ cost_usd_month: 30 })} review={null} canApprove={false} onApprove={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Approve cost" })).toBeNull();
  });
});

const JOB = {
  id: "j1", lane: "work", repo: "o/r", path: ".", title: "Infra", prompt: "P", idempotency_key: "k", state: "awaiting_approval",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: null,
} as unknown as Job;

describe("the job page and the owner route", () => {
  let calls: { url: string; method: string }[] = [];
  beforeEach(() => {
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      calls.push({ url: String(u), method: init?.method ?? "GET" });
      return new Response("{}", { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("AC-8 the job page shows the table and Approve cost posts to the job's infra-approve route", async () => {
    const view = jobView({ ...JOB, infra_estimate: est({ cost_usd_month: 30 }), infra_review: null } as Job);
    render(<JobPane initial={view} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve cost" }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/ops/jobs/j1/infra-approve", method: "POST" }));
  });

  it("AC-8 the ops job page shows the table and Approve cost posts to the job's infra-approve route", async () => {
    render(<JobDetail job={{ ...JOB, infra_estimate: est({ cost_usd_month: 30 }), infra_review: null } as Job} />);
    expect(within(row("Cost")).getByText("needs approval")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve cost" }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/ops/jobs/j1/infra-approve", method: "POST" }));
    cleanup();
    render(<JobDetail job={JOB} />);
    expect(screen.queryByText(/Cost cap/)).toBeNull();
  });

  it("AC-8 a job without infra fields shows no table", () => {
    render(<JobPane initial={jobView(JOB)} />);
    expect(screen.queryByText(/Cost cap/)).toBeNull();
    expect(jobView(JOB).infra).toBeNull();
  });

  it("AC-8 POST /api/ops/jobs/:id/infra-approve posts the hub's infra-approve; a foreign origin is 403", async () => {
    h.send = vi.fn(async () => JOB);
    const { POST } = await import("@/app/api/ops/jobs/[id]/infra-approve/route");
    const req = (origin: string) => new Request("https://planner.example.com/api/ops/jobs/J1/infra-approve", { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" });
    const ctx = { params: Promise.resolve({ id: "J1" }) };
    expect((await POST(req("https://evil.test"), ctx)).status).toBe(403);
    expect(h.send).not.toHaveBeenCalled();
    expect((await POST(req("https://planner.example.com"), ctx)).status).toBe(200);
    expect(h.send).toHaveBeenCalledWith("POST", "/jobs/J1/infra-approve", {});
  });
});
