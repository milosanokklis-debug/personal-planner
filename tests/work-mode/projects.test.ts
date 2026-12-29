import { describe, expect, it, vi } from "vitest";
import { HubError, type DeviceUsage, type Project, type ProjectSection, type ProjectSummary, type RunTotals } from "@ops-hub/client";
import { capKey, doneGate, laneWeekly, projectProgress, runningJobs, sectionProgress, stepEntries, usageRows, weeklyShare } from "@/lib/ops/projects-shape";
import { fetchLaneProjects, fetchProjectPage, validateProject } from "@/lib/ops/projects";
import { isClosed } from "@/lib/ops/work-mode-stats";
import type { PersonClient } from "@/lib/ops/hub";

const section = (key: string, state: ProjectSection["state"]): ProjectSection => ({
  key, position: 0, title: key, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
  created_at: "", updated_at: "", state, job: null,
});
const T = (cost: number): RunTotals => ({ runs: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: cost, num_turns: 1 });
const totals = (runs: number, cost: number) => ({ runs, cost_usd: cost, input_tokens: runs * 10, output_tokens: runs });

describe("project data helper", () => {
  it("step 3: done/total from a project's sections (done, running, skipped, failed)", () => {
    expect(sectionProgress([section("a", "done"), section("b", "done"), section("c", "active"), section("d", "skipped"), section("e", "failed")]))
      .toEqual({ done: 2, total: 5 });
    expect(sectionProgress([])).toEqual({ done: 0, total: 0 });
  });

  it("step 3: done/total from a project summary's counts", () => {
    const counts: ProjectSummary["sections"] = { total: 4, done: 1, failed: 1, active: 1, ready: 0, blocked: 0, skipped: 1 };
    expect(sectionProgress(counts)).toEqual({ done: 1, total: 4 });
  });

  it("step 3: counted and manual usage stay apart", () => {
    const rows = usageRows({ usage: totals(7, 12.4), usage_manual: totals(1, 0.9) } as Pick<Project, "usage" | "usage_manual">);
    expect(rows.map((r) => [r.counted, r.usage.runs, r.usage.cost_usd])).toEqual([[true, 7, 12.4], [false, 1, 0.9]]);
  });

  it("cost totals: each row says how many runs reported no cost; none and an older hub say nothing", () => {
    const rows = (counted?: number, manual?: number) => usageRows({ usage: { ...totals(7, 12.4), runs_without_cost: counted }, usage_manual: { ...totals(1, 0.9), runs_without_cost: manual } }).map((r) => r.noCost);
    expect(rows(3, 1)).toEqual(["3 runs reported no cost", "1 run reported no cost"]);
    expect(rows(0, undefined)).toEqual([null, null]);
  });

  it("step 1 (a): a 5% week with 51% on projects reads 2.6% and is under a 35% cap", () => {
    const s = weeklyShare({ totals: T(100), projects: T(51) }, 35, { pct: 5, resets_at: 0 });
    expect(s?.text).toBe("2.6% of the week (5% used × 51% on projects), cap 35%");
    expect(s?.over).toBe(false);
  });

  it("step 1 (b): no weekly reading reads unknown and is never over", () => {
    const s = weeklyShare({ totals: T(100), projects: T(51) }, 35, null);
    expect(s?.text).toBe("unknown share of the week, cap 35%");
    expect(s?.over).toBe(false);
  });

  it("step 1 (c, d): a cap of 0 is over with a weekly reading, not without one", () => {
    expect(weeklyShare({ totals: T(100), projects: T(51) }, 0, { pct: 5, resets_at: 0 })?.over).toBe(true);
    expect(weeklyShare({ totals: T(100), projects: T(51) }, 0, null)?.over).toBe(false);
  });

  it("step 1 (e): over when share >= cap (70% x 51% = 35.7 >= 35), not over just below", () => {
    expect(weeklyShare({ totals: T(100), projects: T(51) }, 35, { pct: 70, resets_at: 0 })).toMatchObject({ over: true, text: "35.7% of the week (70% used × 51% on projects), cap 35%" });
    expect(weeklyShare({ totals: T(100), projects: T(50) }, 35, { pct: 70, resets_at: 0 })?.over).toBe(true);
    expect(weeklyShare({ totals: T(100), projects: T(49) }, 35, { pct: 70, resets_at: 0 })?.over).toBe(false);
  });

  it("step 1: no lane spend gives an unknown share, not over, like the listener", () => {
    const s = weeklyShare({ totals: T(0), projects: T(0) }, 35, { pct: 5, resets_at: 0 });
    expect(s?.over).toBe(false);
    expect(s?.text).toContain("unknown");
  });

  it("step 1 (c): a cap of 0 is over with a weekly reading even when the lane has no spend, like the listener", () => {
    expect(weeklyShare({ totals: T(0), projects: T(0) }, 0, { pct: 5, resets_at: 0 })?.over).toBe(true);
  });

  it("step 3: no summary or no projects field (older hub) gives no share", () => {
    expect(weeklyShare(null, 50, { pct: 5, resets_at: 0 })).toBeNull();
    expect(weeklyShare({ totals: T(10) } as never, 50, { pct: 5, resets_at: 0 })).toBeNull();
  });

  it("hub v3.77: an AUTO project at the done gate reads verifying, a verified one names when", () => {
    const p = (o: Partial<Project>) => ({ state: "active", drive: "auto", verify_requested_at: null, verified_at: null, ...o }) as Project;
    expect(doneGate(p({ verify_requested_at: "2026-12-19T10:00:00Z" }))).toBe("Verifying before done");
    expect(doneGate(p({ state: "done", verify_requested_at: "2026-12-19T10:00:00Z", verified_at: "2026-12-19T11:30:00Z" })))
      .toMatch(/^Verified /);
    expect(doneGate(p({}))).toBeNull();
    expect(doneGate(p({ drive: "plan", state: "done" }))).toBeNull();
    expect(doneGate({ state: "active", drive: "auto" } as Project)).toBeNull();
  });

  it("step 3: each lane has its own cap setting", () => {
    expect(capKey("personal")).toBe("project_usage_cap_pct");
    expect(capKey("work")).toBe("project_usage_cap_pct_work");
  });
});

describe("fetchLaneProjects subjobs (step 9)", () => {
  const summary = (id: string, state: ProjectSummary["state"]): ProjectSummary => ({
    id, lane: "work", title: id, state, drive: "plan", doc_version: 1, updated_at: "", change_seq: 0,
    sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 },
  });
  const pjob = (id: string, state: string, role: string) => ({ id, lane: "work", repo: "acme/api", title: `Job ${id}`, state, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: role });
  const project = (id: string, jobs: ReturnType<typeof pjob>[], sections: ProjectSection[] = []) => ({ id, sections, jobs }) as unknown as Project;
  const client = (projects: ProjectSummary[], get: (id: string) => Promise<Project>) => ({
    listProjects: vi.fn(async () => projects),
    getSettings: vi.fn(async () => ({})),
    runSummary: vi.fn(async () => ({})),
    getUsageWindows: vi.fn(async () => []),
    getProject: vi.fn(get),
  }) as unknown as PersonClient & { getProject: ReturnType<typeof vi.fn> };

  it("groups the non-plan jobs of active and paused projects by section title", async () => {
    const api = { ...section("api", "active"), title: "API", job: { id: "j1", state: "building" as const, title: "Job j1", pr_url: null, pr_urls: [] } };
    const c = client([summary("p1", "active"), summary("p2", "paused"), summary("p3", "done"), summary("p4", "planning")], async (id) =>
      id === "p1" ? project("p1", [pjob("j0", "building", "plan"), pjob("j1", "building", "section"), pjob("j2", "done", "section"), pjob("j3", "queued", "change")], [api]) : project(id, []));
    const r = await fetchLaneProjects(c, "work");
    expect(c.getProject.mock.calls.map(([id]) => id).sort()).toEqual(["p1", "p2"]);
    expect(r.subjobs.p1).toEqual([
      { label: "API", jobs: [expect.objectContaining({ id: "j1", state: "building", title: "Job j1" })] },
      { label: "Project jobs", jobs: [expect.objectContaining({ id: "j2", state: "done" }), expect.objectContaining({ id: "j3", state: "queued" })] },
    ]);
    expect(r.subjobs.p2).toEqual([]);
    expect(r.subjobs.p3).toBeUndefined();
  });

  it("a rejected getProject leaves that project without subjobs and the page still loads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = client([summary("p1", "active"), summary("p2", "active")], async (id) => {
      if (id === "p1") throw new Error("hub down");
      return project("p2", [pjob("j9", "building", "change")]);
    });
    const r = await fetchLaneProjects(c, "work");
    expect(r.projects).toHaveLength(2);
    expect(r.subjobs.p1).toBeUndefined();
    expect(r.subjobs.p2).toEqual([{ label: "Project jobs", jobs: [expect.objectContaining({ id: "j9" })] }]);
  });

  it("step 1: keeps closed jobs (the client hides them); isClosed marks exactly the failed and done ones", async () => {
    const c = client([summary("p1", "active")], async () =>
      project("p1", [pjob("j1", "building", "change"), pjob("j2", "failed", "change"), pjob("j3", "done", "change")]));
    const jobs = (await fetchLaneProjects(c, "work")).subjobs.p1.flatMap((g) => g.jobs);
    expect(jobs.map((j) => j.id)).toEqual(["j1", "j2", "j3"]);
    expect(jobs.filter(isClosed).map((j) => j.id)).toEqual(["j2", "j3"]);
  });

  it("loads at most 10 projects", async () => {
    const c = client(Array.from({ length: 12 }, (_, i) => summary(`p${i}`, "active")), async (id) => project(id, []));
    await fetchLaneProjects(c, "work");
    expect(c.getProject).toHaveBeenCalledTimes(10);
  });

  it("scan line: the next section's title and the running count per open project, from the same reads", async () => {
    const billing = { ...section("billing", "ready"), position: 1, title: "Billing API" };
    const done = { ...section("auth", "done"), position: 0, title: "Auth" };
    const c = client([summary("p1", "active"), summary("p2", "done")], async (id) =>
      project(id, [pjob("j1", "building", "change"), pjob("j2", "done", "change")], [billing, done]));
    const r = await fetchLaneProjects(c, "work");
    expect(c.getProject).toHaveBeenCalledTimes(1);
    expect(r.next.p1).toBe("Billing API");
    expect(r.running.p1).toBe(1);
    expect(r.next.p2).toBeUndefined();
  });
});

describe("the lane's weekly reading (step 2)", () => {
  const NOW = 1_800_000_000;
  const dev = (id: string, lane: "work" | "personal", observedAt: number, pct: number | null, resetsAt: number | null): DeviceUsage => ({
    device_id: id, device_name: `pc-${id}`, lane, source: "stream", windows: { seven_day: { pct, resets_at: resetsAt, status: "allowed" } },
    observed_at: new Date(observedAt * 1000).toISOString(), updated_at: new Date(observedAt * 1000).toISOString(),
  });

  it("step 2: the newest lane reading with a reset ahead wins; other lanes are ignored", () => {
    const rows = [dev("a", "work", NOW - 600, 3, NOW + 3600), dev("b", "work", NOW - 60, 5, NOW + 3600), dev("p", "personal", NOW, 90, NOW + 3600)];
    expect(laneWeekly(rows, "work", NOW)).toEqual({ pct: 5, resets_at: NOW + 3600 });
  });

  it("step 2: a reading whose reset has passed, a null pct, or no rows is no reading", () => {
    expect(laneWeekly([dev("a", "work", NOW - 60, 5, NOW - 1)], "work", NOW)).toBeNull();
    expect(laneWeekly([dev("a", "work", NOW - 60, null, NOW + 3600)], "work", NOW)).toBeNull();
    expect(laneWeekly([dev("a", "work", NOW - 60, 5, NOW - 1), dev("b", "work", NOW - 600, 4, NOW + 3600)], "work", NOW)).toEqual({ pct: 4, resets_at: NOW + 3600 });
    expect(laneWeekly(null, "work", NOW)).toBeNull();
  });

  const pageClient = (windows: () => Promise<DeviceUsage[]>) => ({
    getProject: vi.fn(async () => ({ id: "p1", lane: "work" }) as unknown as Project),
    getSettings: vi.fn(async () => ({ project_usage_cap_pct_work: 35 })),
    runSummary: vi.fn(async () => ({ totals: T(100), projects: T(51) })),
    getUsageWindows: vi.fn(windows),
  }) as unknown as PersonClient & { getUsageWindows: ReturnType<typeof vi.fn> };

  it("step 2: the project page shows the lane's weekly share against the cap", async () => {
    const now = Math.floor(Date.now() / 1000);
    const c = pageClient(async () => [dev("a", "work", now - 60, 5, now + 86_400)]);
    const r = await fetchProjectPage(c, "p1", async () => [] as never);
    expect(c.getUsageWindows).toHaveBeenCalledWith({ lane: "work" });
    expect(r.share).toMatchObject({ over: false, text: "2.6% of the week (5% used × 51% on projects), cap 35%" });
  });

  it("step 2: an older hub without the usage route shows unknown, not over", async () => {
    const r = await fetchProjectPage(pageClient(() => Promise.reject(new HubError(404, "not_found", ""))), "p1", async () => [] as never);
    expect(r.share).toMatchObject({ over: false, text: "unknown share of the week, cap 35%" });
  });
});

describe("project page helpers: running jobs, progress, step entries", () => {
  const pj = (id: string, role: "plan" | "section" | "change", state: string, section_key?: string | null) =>
    ({ id, title: id, state, project_role: role, lane: "work", repo: null, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, ...(section_key === undefined ? {} : { section_key }) }) as never;
  const sec = (key: string, position: number, state: ProjectSection["state"], jobId?: string) =>
    ({ ...section(key, state), position, job: jobId ? { id: jobId, state: "done" as const, title: key, pr_url: null, pr_urls: [] } : null });
  const proj = (sections: ProjectSection[], jobs: unknown[]) => ({ sections, jobs }) as never;
  const entries = (p: never, show: boolean) => stepEntries(p, show).map((e: { kind: string; key: string; sectionKey?: string | null }) => (e.kind === "job" ? `job:${e.key}@${e.sectionKey ?? "-"}` : `section:${e.key}`));

  it("runningJobs returns jobs of any role in the shared RUNNING set or review", () => {
    const p = proj([sec("a", 0, "active", "j1")], [pj("j1", "section", "running"), pj("j2", "change", "running"), pj("j3", "change", "done"), pj("j4", "plan", "building")]);
    expect(runningJobs(p).map((j: { id: string }) => j.id)).toEqual(["j1", "j2", "j4"]);
  });

  it("runningJobs keeps claimed, qualifying, approved, building and review; not done", () => {
    const states = ["claimed", "qualifying", "approved", "building", "review", "done"];
    const p = proj([], states.map((st) => pj(st, "change", st)));
    expect(runningJobs(p).map((j: { id: string }) => j.id)).toEqual(["claimed", "qualifying", "approved", "building", "review"]);
  });

  it("projectProgress counts every job that is not a section's current job, and closed ones as done", () => {
    const secs = [sec("a", 0, "done", "j1"), sec("b", 1, "ready"), sec("c", 2, "ready")];
    const jobs = [pj("plan", "plan", "done"), pj("j1", "section", "done"), pj("j2", "change", "running")];
    expect(projectProgress(proj(secs, jobs))).toEqual({ done: 2, total: 5 });
    expect(projectProgress(proj(secs, [...jobs, pj("j3", "change", "cancelled")]))).toEqual({ done: 3, total: 6 });
  });

  it("plan, section, earlier try, change and pm: jobs all count and each is one step entry with its section", () => {
    const secs = [sec("b", 1, "ready"), sec("a", 0, "active", "s2")];
    const jobs = [
      pj("plan", "plan", "done", null), pj("s1", "section", "dead", "a"), pj("s2", "section", "building", "a"),
      pj("c1", "change", "done", null), pj("pm", "change", "review", null), pj("orphan", "section", "dead", "gone"),
    ];
    expect(projectProgress(proj(secs, jobs))).toEqual({ done: 4, total: 7 });
    expect(entries(proj(secs, jobs), true)).toEqual([
      "job:plan@-", "section:a", "job:s1@a", "job:s2@a", "job:c1@-", "job:pm@-", "job:orphan@gone", "section:b",
    ]);
    expect(entries(proj(secs, jobs), false)).toEqual(["section:a", "job:s2@a", "job:pm@-", "section:b"]);
  });

  it("stepEntries orders sections and every job, falls back to sections[].job for an older hub, hides finished ones unless shown", () => {
    const secs = [sec("b", 1, "active", "j2"), sec("a", 0, "done", "j1"), sec("c", 2, "ready")];
    const jobs = [pj("j1", "section", "done"), pj("x", "change", "running"), pj("j2", "section", "building"), pj("y", "change", "done"), pj("z", "change", "queued")];
    expect(entries(proj(secs, jobs), true)).toEqual(["section:a", "job:j1@a", "job:x@-", "section:b", "job:j2@b", "job:y@-", "job:z@-", "section:c"]);
    expect(entries(proj(secs, jobs), false)).toEqual(["job:x@-", "section:b", "job:j2@b", "job:z@-", "section:c"]);
  });
});

describe("validateProject kind (hub v3.76)", () => {
  const base = { lane: "work", title: "T", proposal: "P", idempotency_key: "k" };
  it("a workspace has no repos; a coding project keeps them; no kind stays as before", () => {
    expect(validateProject({ ...base, kind: "workspace" })).toEqual({ ok: true, value: { ...base, kind: "workspace", repos: [] } });
    expect(validateProject({ ...base, kind: "coding", repos: ["o/r"] })).toEqual({ ok: true, value: { ...base, kind: "coding", repos: ["o/r"] } });
    expect(validateProject({ ...base, repos: ["o/r"] })).toEqual({ ok: true, value: { ...base, repos: ["o/r"] } });
  });
  it("refuses a workspace with repos and an unknown kind", () => {
    expect(validateProject({ ...base, kind: "workspace", repos: ["o/r"] })).toEqual({ ok: false, error: "a workspace has no repos" });
    expect(validateProject({ ...base, kind: "notes" })).toEqual({ ok: false, error: "kind must be coding or workspace" });
  });
});

describe("validateProject mode (hub v3.103)", () => {
  const base = { lane: "work", title: "T", proposal: "P", idempotency_key: "k", repos: [] };
  it("keeps managed and classic; no mode stays without one", () => {
    expect(validateProject({ ...base, mode: "managed" })).toEqual({ ok: true, value: { ...base, mode: "managed" } });
    expect(validateProject({ ...base, mode: "classic" })).toEqual({ ok: true, value: { ...base, mode: "classic" } });
    expect(validateProject(base)).toStrictEqual({ ok: true, value: base });
  });
  it("refuses an unknown mode and a managed workspace", () => {
    expect(validateProject({ ...base, mode: "auto" })).toEqual({ ok: false, error: "mode must be classic or managed" });
    expect(validateProject({ ...base, kind: "workspace", mode: "managed" })).toEqual({ ok: false, error: "a workspace cannot be AI-managed" });
  });
});
