import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobHistoryItem, ProjectSummary } from "@ops-hub/client";
import { etaText } from "@/lib/ops/eta";
import { loadEtas } from "@/lib/ops/etas";
import type { PersonClient } from "@/lib/ops/hub";
import type { Job } from "@/lib/ops/job-state";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const MIN = 60_000;
const at = (min: number) => new Date(NOW + min * MIN).toISOString();
const est = { bucket: "M", reason: "r", basis_job_ids: [], low_confidence: false, min_minutes: 30, max_minutes: 60 };
const job = (id: string, over: Record<string, unknown> = {}) => ({
  id, lane: "work", repo: "o/app", title: id, state: "building", attempts: 1, created_at: at(-600),
  estimate: est, questions: [], flags: [], progress: [], scheduled: null, ...over,
}) as unknown as Job;
const start = (min: number) => ({ id: `s${min}`, at: at(min), text: "builder started on x" });
const notes = Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, at: at(-19 + i), text: `note ${i}` }));
const long = (over: Record<string, unknown> = {}) => job("long", { progress: notes, progress_truncated: true, ...over });
const history = [20, 20, 20].map((builder_minutes, i) => ({ id: `h${i}`, repo: "o/app", builder_minutes }) as unknown as JobHistoryItem);
const finished = history.map((h) => job(h.id, { state: "done", last_activity_at: at(-900) }));
const unsized = () => job("u", { estimate: null, progress: [start(-5)] });

const jobHistory = vi.fn<PersonClient["jobHistory"]>();
const getJob = vi.fn<(id: string) => Promise<Job>>();
const client = { jobHistory, getJob } as unknown as PersonClient;
const text = async (jobs: Job[], id: string) => etaText((await loadEtas(client, jobs, [])).jobs[id], Date.now(), "America/New_York").text;

describe("loadEtas", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    delete (globalThis as { __opsEtaReads?: unknown }).__opsEtaReads;
    jobHistory.mockReset().mockResolvedValue(history);
    getJob.mockReset().mockResolvedValue(long({ progress: [start(-20), ...notes] }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("AC-4.1 a build with more than 20 progress entries keeps its real start, read once", async () => {
    expect(await text([long()], "long")).toBe("ETA ~3:10-3:40 PM EST");
    for (let i = 0; i < 50; i++) await loadEtas(client, [long()], []);
    expect(getJob).toHaveBeenCalledTimes(1);
  });

  it("AC-4.1 a start seen in the list is kept once it scrolls out, with no read", async () => {
    await loadEtas(client, [long({ progress: [start(-20)], progress_truncated: false })], []);
    expect(await text([long()], "long")).toBe("ETA ~3:10-3:40 PM EST");
    expect(getJob).not.toHaveBeenCalled();
  });

  it("AC-4.1 a newer start replaces the kept one; another attempt is read again", async () => {
    await loadEtas(client, [long()], []);
    expect(await text([long({ progress: [start(-2)] })], "long")).toBe("ETA ~3:28-3:58 PM EST");
    expect(await text([long()], "long")).toBe("ETA ~3:28-3:58 PM EST");
    getJob.mockResolvedValue(long({ attempts: 2, progress: [start(-20), start(-1), ...notes] }));
    expect(await text([long({ attempts: 2 })], "long")).toBe("ETA ~3:29-3:59 PM EST");
    expect(getJob).toHaveBeenCalledTimes(2);
  });

  it("AC-4.1 loads at the same moment share one read", async () => {
    await Promise.all([1, 2, 3].map(() => loadEtas(client, [long(), unsized(), ...finished], [])));
    expect(getJob).toHaveBeenCalledTimes(1);
    expect(jobHistory).toHaveBeenCalledTimes(1);
  });

  it("AC-4.2 the history is read only for a job without a size, at most 4 times a day, 50 jobs each", async () => {
    await loadEtas(client, [job("a", { progress: [start(-5)] }), ...finished], []);
    expect(jobHistory).not.toHaveBeenCalled();
    expect(await text([unsized(), ...finished], "u")).toBe("Rough ETA ~3:15 PM EST");
    for (let i = 0; i < 24 * 60; i += 5) {
      vi.setSystemTime(NOW + i * MIN);
      await loadEtas(client, [unsized(), ...finished], []);
    }
    expect(jobHistory).toHaveBeenCalledTimes(4);
    expect(jobHistory).toHaveBeenCalledWith({ limit: 50 });
  });

  it("AC-4.2 a hub that keeps failing is not asked more often", async () => {
    jobHistory.mockRejectedValue(new Error("boom"));
    getJob.mockRejectedValue(new Error("boom"));
    for (let i = 0; i < 24 * 60; i += 5) {
      vi.setSystemTime(NOW + i * MIN);
      await loadEtas(client, [long(), unsized(), ...finished], []);
    }
    expect(jobHistory).toHaveBeenCalledTimes(4);
    expect(getJob).toHaveBeenCalledTimes(24);
  });

  it("AC-4.3 failed extra reads fall back to a rough ETA or say there is no history", async () => {
    jobHistory.mockRejectedValue(new Error("boom"));
    getJob.mockRejectedValue(new Error("boom"));
    expect(await text([long()], "long")).toMatch(/Rough ETA|rough ETA/);
    expect(await text([unsized(), ...finished], "u")).toBe("No ETA yet · not sized, no history");
  });

  it("AC-4.3 a failed history read keeps the last one", async () => {
    await loadEtas(client, [unsized(), ...finished], []);
    jobHistory.mockRejectedValue(new Error("boom"));
    vi.setSystemTime(NOW + 361 * MIN);
    const later = unsized();
    expect(etaText((await loadEtas(client, [later, ...finished], [])).jobs.u, NOW, "America/New_York").text).toBe("Rough ETA ~3:15 PM EST");
    expect(jobHistory).toHaveBeenCalledTimes(2);
  });

  it("AC-4.4 gives a plan to every open job and project, and none to closed ones", async () => {
    const p = (id: string, state: string) => ({ id, lane: "work", state, drive: "auto", updated_at: at(0), sections: { total: 0, failed: 0, ready: 0, blocked: 0 }, estimate: null }) as unknown as ProjectSummary;
    const etas = await loadEtas(client, [job("a", { progress: [start(-5)] }), job("f", { state: "failed" }), ...finished], [p("p1", "active"), p("p2", "done")]);
    expect(Object.keys(etas.jobs).sort()).toEqual(["a", "f"]);
    expect(Object.keys(etas.projects)).toEqual(["p1"]);
  });
});
