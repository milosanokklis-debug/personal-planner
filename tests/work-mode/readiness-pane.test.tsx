// @vitest-environment jsdom
import type { ManagedMode, ReadinessCondition } from "@ops-hub/client";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReadinessPage from "@/app/(work-mode)/ops/work-mode/readiness/page";
import Loading from "@/app/(work-mode)/ops/work-mode/readiness/loading";
import { OverviewPane } from "@/components/work-mode/overview-pane";
import { ReadinessPane } from "@/components/work-mode/readiness-pane";
import { DEFAULT_ZONE, formatIn } from "@/lib/ops/zone";

const load = vi.hoisted(() => ({ managed: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/ops/checks", () => ({ laneMarks: async () => ({ nav: false }) }));
vi.mock("@/lib/ops/managed-mode", () => ({ loadManagedMode: load.managed }));

const NOW = "2026-12-28T12:00:00.000Z";
const COST = { cost_usd: 60, done_jobs: 24, jobs: 26, without_cost: 1, cost_per_job: 2.5 };
type Key = ReadinessCondition["key"];
/** All four pass; `over` changes single conditions. */
const mode = (over: Partial<Record<Key, object>> = {}, o: Partial<ManagedMode> = {}): ManagedMode => {
  const conditions = ([
    { key: "finished_work", state: "pass", projects: [{ id: "p1", title: "Billing" }, { id: "p2", title: "Reports" }] },
    { key: "settled_by_pm", state: "pass", settled: 9, ended: 10, open: 3, share: 0.9, jobs: 31 },
    { key: "cost_per_job", state: "pass", managed: COST, classic: { cost_usd: 90, done_jobs: 30, jobs: 33, without_cost: 2, cost_per_job: 3 } },
    { key: "fast_fixes", state: "pass", open: 1, merged: 0, closed: 4, undone: 2, dropped: 5 },
  ] as ReadinessCondition[]).map((c) => ({ ...c, ...over[c.key] }) as ReadinessCondition);
  return {
    default_mode: "classic", ready: conditions.every((c) => c.state === "pass"), done_jobs: 24,
    targets: { projects: 2, done_jobs: 20, settled_share: 0.8, ended_cases: 5, cost_jobs: 10, cost_days: 30, sample_jobs: 100 }, conditions, ...o,
  };
};
const show = (m: ManagedMode) => render(<ReadinessPane initial={{ managed: m, readAt: NOW }} />);
const condition = (name: string) => within(screen.getByRole("article", { name }));
const texts = (name: string, all: (string | RegExp)[]) => { for (const t of all) expect(condition(name).getByText(t), String(t)).toBeTruthy(); };

let answer: () => Response | Promise<Response>;
let sent: { url: string; method: string; body: unknown }[];
beforeEach(() => {
  sent = [];
  answer = () => new Promise(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer();
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("ReadinessPane: the four conditions", () => {
  it("shows a pass in words, with the number, the target, the sample and the counting rule of each", () => {
    show(mode());
    expect(screen.getByText("Ready: all 4 conditions pass.")).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(4);
    texts("Finished work", ["Pass", "2 finished projects, 24 done jobs", "At least 2 projects and 20 done jobs", "All managed projects", /with at least one done job/]);
    expect(condition("Finished work").getByRole("link", { name: "Billing" }).getAttribute("href")).toBe("/ops/work-mode/project/p1");
    expect(condition("Finished work").getByRole("link", { name: "Reports" })).toBeTruthy();
    texts("Settled by the PM alone", ["Pass", "9 of 10 cases (90%)", "At least 80%", "31 closed jobs with 10 ended cases; 3 cases still open", /10 minutes after its end/]);
    texts("Cost per done job", ["Pass", "Managed $2.50, classic $3.00", "Managed no higher than classic", "Managed: 24 done of 26 jobs, 1 left out without a cost. Classic: 30 done of 33 jobs, 2 left out without a cost.", /last 30 days/, /compares averages, not equal jobs/, /deleted after 30 days/]);
    texts("Fast fixes", ["Pass", "0 wait for their permanent fix", "None waits", "4 closed, 1 not merged yet; apart: 2 undone, 5 dropped", /permanent PR merged/]);
  });

  it("shows a fail in words and never rounds a share up to its target", () => {
    show(mode({ settled_by_pm: { state: "fail", settled: 159, ended: 200, share: 0.795 }, fast_fixes: { state: "fail", merged: 1 } }));
    expect(screen.getByText("Not ready yet: 2 of 4 conditions pass.")).toBeTruthy();
    texts("Settled by the PM alone", ["Fail", "159 of 200 cases (79%)"]);
    texts("Fast fixes", ["Fail", "1 waits for its permanent fix"]);
  });

  it("says Not enough data, with what it needs, instead of a number that means nothing", () => {
    const none = { cost_usd: 0, done_jobs: 0, jobs: 0, without_cost: 0, cost_per_job: null };
    show(mode({
      finished_work: { state: "not_enough_data", projects: [] }, settled_by_pm: { state: "not_enough_data", settled: 0, ended: 0, open: 0, share: null, jobs: 0 },
      cost_per_job: { state: "not_enough_data", managed: none, classic: none }, fast_fixes: { state: "not_enough_data", open: 0, closed: 0, undone: 0, dropped: 0 },
    }, { done_jobs: 1 }));
    expect(screen.getAllByText("Not enough data")).toHaveLength(4);
    texts("Finished work", ["0 finished projects, 1 done job"]);
    texts("Settled by the PM alone", ["No ended case yet", /under 20 done managed jobs or under 5 ended cases/]);
    texts("Cost per done job", ["Managed: no done job yet, classic: no done job yet", /under 10 done jobs with a cost on either side/]);
    expect(screen.queryByText(/NaN|null|undefined/)).toBeNull();
  });
});

describe("ReadinessPane: reading again", () => {
  it("does not poll, says when the numbers were read, and reads again on Refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show(mode());
    expect(screen.getByText(`Read ${formatIn(DEFAULT_ZONE, NOW, "short")}.`)).toBeTruthy();
    vi.advanceTimersByTime(3_600_000);
    expect(sent).toEqual([]);
    vi.useRealTimers();
    answer = () => Response.json({ managed: mode({ fast_fixes: { state: "fail", merged: 2 } }), readAt: "2026-12-28T12:30:00.000Z" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("2 wait for their permanent fix");
    expect(sent).toEqual([{ url: "/api/ops/managed-mode?refresh=1", method: "GET", body: undefined }]);
  });

  it("says so when the numbers are under a minute old, and keeps them when the read fails", async () => {
    show(mode());
    answer = () => Response.json({ managed: mode(), readAt: NOW });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("These numbers are under a minute old.");
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The hub is unavailable.");
    expect(screen.getAllByRole("article")).toHaveLength(4);
  });
});

describe("ReadinessPane: the default mode", () => {
  const early = mode({ settled_by_pm: { state: "fail" }, cost_per_job: { state: "not_enough_data" } });
  const toManaged = () => fireEvent.click(screen.getByRole("button", { name: "Make AI-managed the default" }));
  const puts = () => sent.filter((x) => x.method === "PUT");
  const saved = (m: ManagedMode) => () => Response.json({ managed: m, readAt: NOW });

  it("asks before an early switch, names the unmet conditions, and sends nothing on cancel", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    show(early);
    expect(screen.getByText("New projects start as Classic.")).toBeTruthy();
    toManaged();
    const asked = confirm.mock.calls[0][0]!;
    for (const t of ["Settled by the PM alone: Fail", "Cost per done job: Not enough data"]) expect(asked).toContain(t);
    for (const t of ["Finished work", "Fast fixes"]) expect(asked).not.toContain(t);
    expect(sent).toEqual([]);
    expect(screen.getByText("New projects start as Classic.")).toBeTruthy();
  });

  it("sends the confirmation only after a yes, then shows the new default", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    answer = saved({ ...early, default_mode: "managed" });
    show(early);
    toManaged();
    await screen.findByText("New projects start as AI-managed.");
    expect(puts()).toEqual([{ url: "/api/ops/managed-mode", method: "PUT", body: { default_mode: "managed", confirm_not_ready: true } }]);
  });

  it("switches without a dialog when all conditions pass, and always back to Classic", async () => {
    const confirm = vi.spyOn(window, "confirm");
    answer = saved(mode({}, { default_mode: "managed" }));
    show(mode());
    toManaged();
    await screen.findByText("New projects start as AI-managed.");
    answer = saved(early);
    fireEvent.click(screen.getByRole("button", { name: "Switch back to Classic" }));
    await screen.findByText("New projects start as Classic.");
    expect(puts().map((x) => x.body)).toEqual([{ default_mode: "managed" }, { default_mode: "classic" }]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("takes one click at a time, shows the hub's refusal and keeps the old value", async () => {
    let done: (r: Response) => void = () => {};
    answer = () => new Promise((resolve) => { done = resolve; });
    show(mode());
    toManaged();
    toManaged();
    expect(puts()).toHaveLength(1);
    done(Response.json({ error: "owner_only", detail: "only the owner changes this" }, { status: 403 }));
    expect((await screen.findByRole("alert")).textContent).toContain("only the owner changes this");
    expect(screen.getByText("New projects start as Classic.")).toBeTruthy();
  });

  it("reads the numbers again when the hub finds a condition unmet that passed on the page", async () => {
    answer = () => sent.length === 1 ? Response.json({ error: "not_ready", detail: "confirm_not_ready" }, { status: 409 }) : saved(early)();
    show(mode());
    toManaged();
    expect((await screen.findByRole("alert")).textContent).toContain("The conditions changed");
    expect(await screen.findByText("Not ready yet: 2 of 4 conditions pass.")).toBeTruthy();
    expect(screen.getByText("New projects start as Classic.")).toBeTruthy();
  });
});

describe("the readiness page", () => {
  it("has a guide in three parts", () => {
    show(mode());
    for (const name of ["Start a managed project", "Talk to its PM", "Switch back"]) expect(screen.getByRole("heading", { name })).toBeTruthy();
  });

  it("tells that the hub needs an update, and that it failed", async () => {
    load.managed.mockResolvedValue({ ok: false, reason: "old_hub" });
    render(await ReadinessPage());
    expect(screen.getByRole("alert").textContent).toContain("The hub needs an update");
    cleanup();
    load.managed.mockResolvedValue({ ok: false, reason: "unavailable" });
    render(await ReadinessPage());
    expect(screen.getByRole("alert").textContent).toContain("The hub is unavailable.");
  });

  it("has a loading state and a link from the overview", () => {
    render(<Loading />);
    expect(screen.getByRole("status").textContent).toContain("Loading the readiness");
    cleanup();
    render(<OverviewPane initial={{ boards: [], readAt: NOW }} />);
    expect(screen.getByRole("link", { name: "Is AI-managed mode ready?" }).getAttribute("href")).toBe("/ops/work-mode/readiness");
  });
});
