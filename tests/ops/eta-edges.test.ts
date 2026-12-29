import { expect, it, vi } from "vitest";
import type { ProjectSummary } from "@ops-hub/client";
import { etaText } from "@/lib/ops/eta";
import { loadEtas } from "@/lib/ops/etas";
import type { PersonClient } from "@/lib/ops/hub";
import type { Job } from "@/lib/ops/job-state";
import { projectPlan } from "@/lib/ops/project-eta";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const est = (min_minutes: number, max_minutes: number) => ({ bucket: "M", reason: "r", basis_job_ids: [], low_confidence: false, min_minutes, max_minutes });
const job = (over: Record<string, unknown>) => ({
  id: "a", lane: "work", repo: "o/app", title: "a", state: "building", attempts: 1, created_at: at(-600), project_id: "p1", project_role: "section",
  estimate: est(30, 60), questions: [], flags: [], progress: [], scheduled: null, ...over,
}) as unknown as Job;
const line = (over: Record<string, unknown>, jobs: Job[]) => {
  const project = { id: "p1", lane: "work", title: "T", state: "active", drive: "auto", updated_at: at(-30), estimate: null, ...over,
    sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0, ...(over.sections as object) } } as unknown as ProjectSummary;
  const plan = projectPlan(project, { jobs, history: [], starts: {} });
  return plan && etaText(plan, NOW, "America/New_York").text;
};

it("AC-3.13 a project whose build stopped to ask counts only the time that build has left", () => {
  const asked = job({
    state: "needs_answers", progress: [{ id: "s", at: at(-40), text: "builder started on x" }],
    questions: [{ id: "q", text: "?", answer: null, asked_at: at(-20), answered_at: null, audience: "owner" }],
  });
  expect(line({}, [asked])).toBe("~10-40 min left · waits for your answer");
});

it("AC-3.13 a failed section does not stop an AUTO project that has a section ready to start", () => {
  expect(line({ estimate: est(120, 240), sections: { total: 4, failed: 1, ready: 1, done: 2 } }, [])).toBe("Rough ETA ~3:30-4:30 PM EST");
});

it("AC-4.1 a build whose whole progress is listed is not read again to look for its start", async () => {
  const getJob = vi.fn();
  await loadEtas({ getJob, jobHistory: vi.fn() } as unknown as PersonClient, [job({ progress_truncated: false })], []);
  expect(getJob).not.toHaveBeenCalled();
});

it("AC-3.14 a sized running build beside work that is not sized gives only a rough finish", () => {
  const running = job({ progress: [{ id: "s", at: at(-20), text: "builder started on x" }] });
  expect(line({}, [running])).toBe("ETA ~3:10-3:40 PM EST");
  expect(line({}, [running, job({ id: "b", state: "approved", estimate: null })])).toBe("Rough ETA ~3:10-3:40 PM EST");
  expect(line({ sections: { total: 3, active: 1, ready: 2 } }, [running])).toBe("Rough ETA ~3:10-3:40 PM EST");
});
