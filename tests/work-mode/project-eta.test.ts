import { describe, expect, it } from "vitest";
import type { JobHistoryItem, ProjectState, ProjectSummary } from "@ops-hub/client";
import { etaText, type EtaFacts } from "@/lib/ops/eta";
import type { Job } from "@/lib/ops/job-state";
import { projectPlan } from "@/lib/ops/project-eta";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const MIN = 60_000;
const at = (min: number) => new Date(NOW + min * MIN).toISOString();
const est = (min_minutes?: number, max_minutes?: number) => ({ bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, min_minutes, max_minutes });
const counts = (over: Partial<ProjectSummary["sections"]> = {}) => ({ total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0, ...over });
const project = (over: Record<string, unknown> = {}) => ({
  id: "p1", lane: "work", title: "T", state: "active", drive: "auto", updated_at: at(-30), sections: counts(), estimate: null, ...over,
}) as unknown as ProjectSummary;
const job = (id: string, state: string, over: Record<string, unknown> = {}) => ({
  id, lane: "work", repo: "o/app", title: id, state, attempts: 1, created_at: at(-600), project_id: "p1", project_role: "section",
  estimate: est(30, 60), questions: [], flags: [], progress: [], scheduled: null, ...over,
}) as unknown as Job;
const started = (min: number) => ({ progress: [{ id: `s${min}`, at: at(min), text: "builder started on x" }] });

const line = (p: ProjectSummary, jobs: Job[] = [], o: { now?: number; full?: boolean; history?: JobHistoryItem[] } = {}) => {
  const facts: EtaFacts = { jobs, history: o.history ?? [], starts: {} };
  const plan = projectPlan(p, facts);
  return plan && etaText(plan, o.now ?? NOW, "America/New_York", o.full).text;
};

describe("projectPlan", () => {
  it("AC-3.11 one sized building job: its own finish", () => {
    expect(line(project(), [job("a", "building", started(-20))])).toBe("ETA ~3:10-3:40 PM EST");
  });

  it("AC-3.11 the last build's finish, then the ranges of the rest, rough; plan, closed and other projects' jobs do not count", () => {
    const jobs = [
      job("a", "building", started(-20)), job("b", "building", { ...started(-10), repo: "o/b" }), job("c", "approved", { estimate: est(10, 20) }),
      job("plan", "approved", { project_role: "plan", estimate: est(600, 900) }), job("d", "done"), job("x", "approved", { project_id: "p2" }),
    ];
    expect(line(project(), jobs)).toBe("Rough ETA ~3:30-4:10 PM EST");
  });

  it("AC-3.11 two not-started sections of four take their share of the plan's range", () => {
    const p = project({ estimate: est(120, 240), sections: counts({ total: 4, active: 2, ready: 1, blocked: 1 }) });
    expect(line(p, [job("a", "building", started(-20))])).toBe("Rough ETA ~4:10-5:40 PM EST");
  });

  it("AC-3.12 the same facts give the same ETA 10 minutes later, also with nothing building", () => {
    for (const jobs of [[job("a", "building", started(-20))], [job("a", "approved", { handoff_at: at(-10) })]]) {
      expect(line(project(), jobs, { now: NOW + 10 * MIN })).toBe(line(project(), jobs));
    }
    expect(line(project(), [job("a", "approved", { handoff_at: at(-10) })])).toBe("Rough ETA ~3:20-3:50 PM EST");
  });

  it("AC-3.12 a late build makes the project late, in the same steps", () => {
    const jobs = [job("a", "building", started(-61))];
    expect(line(project(), jobs)).toBe("Running late · ETA ~3:29 PM EST");
    expect(line(project(), jobs, { now: NOW + 20 * MIN })).toBe("Running late · ETA ~3:29 PM EST");
  });

  it("AC-3.12 a scheduled job sets the finish from its scheduled time", () => {
    const scheduled = { start_at: at(120), after_job_id: null, after_delay_min: null, trigger_failed: false, released_at: null, due_at: at(120) };
    expect(line(project(), [job("a", "draft", { scheduled })])).toBe("Rough ETA ~5:30-6:00 PM EST");
  });

  it("AC-3.13 only waiting jobs: the time left and what the project waits for", () => {
    expect(line(project(), [job("a", "awaiting_approval"), job("b", "draft")])).toBe("~1-2 h left · waits for your approval");
  });

  it("AC-3.13 a paused project shows the time left only", () => {
    expect(line(project({ state: "paused" }), [job("a", "building", started(-20)), job("b", "approved")])).toBe("~1-2 h left · waits for you to resume it");
  });

  it("AC-3.13 a planning project waits for its plan, the owner's answer or the owner's start", () => {
    const p = project({ state: "planning", estimate: est(600, 900) });
    const plan = (state: string, over = {}) => [job("plan", state, { project_role: "plan", ...over })];
    expect(line(p, plan("qualifying"))).toBe("~10-15 h left · waits for the plan");
    expect(line(p, plan("awaiting_approval"))).toBe("~10-15 h left · waits for your approval");
    expect(line(p, plan("done"))).toBe("~10-15 h left · waits for you to start it");
    expect(line(project({ state: "planning" }))).toBe("Not sized yet · waits for you to start it");
  });

  it("AC-3.13 sections not started: a PLAN project waits for the owner, an AUTO one has a rough finish", () => {
    const over = { estimate: est(60, 120), sections: counts({ total: 2, done: 1, ready: 1 }) };
    expect(line(project({ ...over, drive: "plan" }))).toBe("~30-60 min left · waits for you to start the next section");
    expect(line(project(over))).toBe("Rough ETA ~3:00-3:30 PM EST");
  });

  it("AC-3.13 a failed section with nothing else running waits for a retry or a skip", () => {
    const p = project({ estimate: est(60, 120), sections: counts({ total: 2, failed: 1, blocked: 1 }) });
    expect(line(p, [job("a", "dead")])).toBe("~1-2 h left · waits for you to retry or skip a section");
  });

  it("AC-3.14 nothing left to build: the final check, or no open work", () => {
    const sections = counts({ total: 1, done: 1 });
    expect(line(project({ sections, verify_requested_at: at(-5) }), [job("a", "done")])).toBe("Waits for the PM's final check");
    expect(line(project({ sections }), [job("a", "done")])).toBe("No open work");
  });

  it("AC-3.14 unsized work with no history says so; with history it is rough", () => {
    const jobs = [job("a", "building", { ...started(-5), estimate: null }), ...["h0", "h1", "h2"].map((id) => job(id, "done", { project_id: null }))];
    const history = [20, 20, 20].map((builder_minutes, i) => ({ id: `h${i}`, repo: "o/app", builder_minutes }) as unknown as JobHistoryItem);
    expect(line(project(), jobs)).toBe("No ETA yet · not sized, no history");
    expect(line(project(), jobs, { history })).toBe("Rough ETA ~3:15 PM EST");
  });

  it("AC-3.14 the full form names the work that waits for the owner and what is not sized", () => {
    const jobs = [job("a", "building", started(-20)), job("b", "awaiting_approval"), job("c", "approved", { estimate: null })];
    expect(line(project(), jobs, { full: true })).toBe("Rough ETA ~3:40-4:40 PM EST · 1 job waits, 1 not sized");
  });

  it("AC-3.15 a done or archived project has no ETA; every other state has a line", () => {
    const states: Record<ProjectState, boolean> = { planning: true, active: true, paused: true, done: false, archived: false };
    for (const [state, shown] of Object.entries(states)) expect(line(project({ state }), [job("a", "approved")]) !== null, state).toBe(shown);
  });
});
