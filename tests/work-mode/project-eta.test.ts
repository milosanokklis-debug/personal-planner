import { describe, expect, it } from "vitest";
import type { Project, ProjectSummary } from "@ops-hub/client";
import { etaInputFromProject, etaInputFromSummary, projectEta } from "@/lib/ops/project-eta";

const NOW = new Date("2026-12-04T20:00:00.000Z");
const est = (min?: number, max?: number) => ({ bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, ...(min ? { min_minutes: min, max_minutes: max } : {}) });
const counts = (over: Partial<ProjectSummary["sections"]> = {}) => ({ total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0, ...over });
const row = (over: Record<string, unknown> = {}) => ({
  id: "p1", lane: "work", title: "T", state: "active", drive: "auto", doc_version: 1, updated_at: "2026-12-01T00:00:00Z", sections: counts(), ...over,
}) as unknown as ProjectSummary;
const remaining = (open_jobs: number, sized_jobs: number, min_minutes: number, max_minutes: number) => ({ open_jobs, sized_jobs, min_minutes, max_minutes });

describe("projectEta", () => {
  it("AC-2.1 sized open jobs sum one after another from now, with the ET clock", () => {
    const e = projectEta(etaInputFromSummary(row({ estimate: null, remaining: remaining(2, 2, 50, 100) })), NOW);
    expect(e!.text).toBe("Est. ~50-100 min left · ETA ~3:50-4:40 PM ET");
    expect(e!.label).toMatch(/^Estimate:/);
  });

  it("AC-2.1 the same from a project's jobs: done and plan jobs do not count", () => {
    const job = (id: string, state: string, estimate: unknown, project_role = "section") => ({ id, state, estimate, project_role });
    const p = {
      id: "p1", state: "active", estimate: est(600, 900), sections: [{ key: "a", state: "active", job: { id: "j1" } }, { key: "b", state: "active", job: { id: "j2" } }],
      jobs: [job("plan", "done", est(600, 900), "plan"), job("j1", "building", est(20, 40)), job("j2", "approved", est(30, 60)), job("j3", "done", est(100, 200))],
    } as unknown as Project;
    expect(projectEta(etaInputFromProject(p), NOW)!.text).toBe("Est. ~50-100 min left · ETA ~3:50-4:40 PM ET");
  });

  it("AC-2.2 no sized jobs and no plan range: No estimate yet", () => {
    const e = projectEta(etaInputFromSummary(row({ estimate: est(), remaining: remaining(2, 0, 0, 0), sections: counts({ total: 3, active: 2, ready: 1 }) })), NOW);
    expect(e!.text).toBe("No estimate yet");
    expect(e!.label).toMatch(/^Estimate:.*jobs not sized/);
  });

  it("AC-2.3 a done or archived project has no ETA", () => {
    for (const state of ["done", "archived"]) expect(projectEta(etaInputFromSummary(row({ state, estimate: null, remaining: remaining(1, 1, 10, 20) })), NOW)).toBeNull();
  });

  it("AC-2.4 two not-started sections of four with a plan range 120-240 add 60-120; unsized jobs are counted", () => {
    const e = projectEta(etaInputFromSummary(row({ estimate: est(120, 240), remaining: remaining(2, 1, 30, 60), sections: counts({ total: 4, done: 0, active: 2, ready: 1, blocked: 1 }) })), NOW);
    expect(e!.text).toBe("Est. ~1.5-3 h left · ETA ~4:30-6:00 PM ET · 1 unsized");
  });

  it("AC-2.4 planning with no sections: the whole plan range remains; a finish tomorrow shows the date", () => {
    const e = projectEta(etaInputFromSummary(row({ state: "planning", estimate: est(600, 900), remaining: remaining(0, 0, 0, 0) })), NOW);
    expect(e!.text).toBe("Est. ~10-15 h left · ETA ~Dec 5, 1:00-6:00 AM ET");
  });

  it("AC-2.4 a paused project shows the time left only", () => {
    const e = projectEta(etaInputFromSummary(row({ state: "paused", estimate: null, remaining: remaining(1, 1, 30, 60) })), NOW);
    expect(e!.text).toBe("Est. ~30-60 min left · paused");
  });

  it("AC-2.5 a summary from an older hub without the new fields: No estimate yet", () => {
    expect(projectEta(etaInputFromSummary(row({ sections: counts({ total: 2, ready: 2 }) })), NOW)!.text).toBe("No estimate yet");
  });
});
