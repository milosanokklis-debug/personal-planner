process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadJobWithEta } from "@/lib/ops/jobs";
import { clearKanban } from "@/lib/ops/kanban";
import { loadOverview } from "@/lib/ops/overview";
import { loadLaneBoard } from "@/lib/ops/work-mode-board";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const job = (id: string, over: Record<string, unknown> = {}) => ({
  id, lane: "work", repo: "o/app", title: id, prompt: "P", state: "building", attempts: 1, created_at: at(-600), last_activity_at: at(-1), questions: [], flags: [], scheduled: null,
  progress: [{ id: "s", at: at(-20), text: "builder started on x", step: null, of: null }], estimate: { bucket: "M", reason: "r", basis_job_ids: [], low_confidence: false, min_minutes: 30, max_minutes: 60 }, ...over,
});
const project = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, lane: "work", title: id, state: "active", drive: "auto", updated_at: at(-5), label: null, estimate: null, sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 }, ...over,
});
const RUN = { start: NOW - 20 * 60_000, span: { lo: 30, hi: 60 } };

let calls: string[];
let answers: Record<string, () => Response>;
beforeEach(() => {
  calls = [];
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  delete (globalThis as { __opsEtaReads?: unknown }).__opsEtaReads;
  clearKanban();
  for (const [k, v] of Object.entries({ OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" })) vi.stubEnv(k, v);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  answers = {
    "/v1/jobs": () => Response.json([job("a"), job("p", { lane: "personal", project_id: "pp" }), job("d", { state: "done" }), job("u", { estimate: null })]),
    "/v1/projects": () => Response.json([project("shown"), project("hidden", { label: "archived" })]),
    "/v1/boards": () => Response.json([]),
    "/v1/jobs/a": () => Response.json(job("a")),
  };
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const { pathname } = new URL(String(u));
    calls.push(pathname);
    return answers[pathname]?.() ?? Response.json({ error: "boom", detail: "" }, { status: 500 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the ETAs the pages load", () => {
  it("AC-4.5 a lane board carries its open jobs' ETAs and every project's, hidden labels too, though the history fails", async () => {
    const r = await loadLaneBoard("work", null);
    expect(r.ok && Object.keys(r.value.etas!.jobs).sort()).toEqual(["a", "u"]);
    expect(r.ok && r.value.etas!.jobs.a).toMatchObject({ kind: "clock", runs: [RUN], rough: false });
    expect(r.ok && r.value.etas!.jobs.u).toMatchObject({ kind: "none" });
    expect(r.ok && Object.keys(r.value.etas!.projects).sort()).toEqual(["hidden", "shown"]);
    expect(calls.filter((c) => c === "/v1/jobs/history")).toHaveLength(1);
  });

  it("AC-4.5 the overview carries the ETAs of all three lanes and never reads the projects", async () => {
    const r = await loadOverview();
    expect(r.ok && Object.keys(r.value.etas!.jobs).sort()).toEqual(["a", "p", "u"]);
    await loadOverview();
    expect(calls.filter((c) => c === "/v1/projects")).toEqual([]);
    expect(calls.filter((c) => c === "/v1/boards")).toHaveLength(1);
  });

  it("AC-4.5 a project's ETA on the overview is the one its lane shows", async () => {
    const est = (min_minutes: number, max_minutes: number) => ({ bucket: "L", reason: "r", basis_job_ids: [], low_confidence: false, min_minutes, max_minutes });
    const plan = (id: string, project_id: string, created: number, over: Record<string, unknown> = {}) =>
      job(id, { project_id, project_role: "plan", state: "done", created_at: at(created), ...over });
    const counts = (over: Record<string, number>) => ({ total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0, ...over });
    const of = (id: string, over: Record<string, unknown>) => project(id, { verify_requested_at: null, ...over });
    const projects = [
      of("building", { estimate: est(100, 200), sections: counts({ total: 4, active: 1, ready: 1, blocked: 1, skipped: 1 }) }),
      of("by-hand", { drive: "plan", estimate: est(60, 90), sections: counts({ total: 3, done: 1, ready: 2 }) }),
      of("lost", { estimate: est(60, 90), sections: counts({ total: 3, done: 1, failed: 1, blocked: 1 }) }),
      of("checked", { verify_requested_at: at(-5), sections: counts({ total: 2, done: 1, skipped: 1 }) }),
      of("quiet", { updated_at: at(-90), estimate: est(60, 90), sections: counts({ total: 2, ready: 2 }) }),
      of("paused", { state: "paused", estimate: est(60, 90), sections: counts({ total: 2, ready: 2 }) }),
    ];
    answers["/v1/projects"] = () => Response.json(projects);
    answers["/v1/jobs"] = () => Response.json([
      job("s", { project_id: "building", project_role: "section", created_at: at(-300) }),
      plan("old", "building", -500, { estimate: est(1, 2) }), plan("new", "building", -400, { estimate: est(100, 200) }),
      ...["by-hand", "lost", "paused"].map((id) => plan(`plan-${id}`, id, -400, { estimate: est(60, 90) })),
      plan("plan-quiet", "quiet", -400, { estimate: est(60, 90) }),
    ]);
    answers["/v1/boards"] = () => Response.json([
      { id: "general-work", lane: "work", kind: "standing", name: "General", state: null, drive: null, updated_at: null, verify_requested_at: null, progress: { open: 0, running: 0, done: 0, total: 0 } },
      ...projects.map(({ id, lane, title, state, drive, updated_at, verify_requested_at, sections }) =>
        ({ id, lane, kind: "project", name: title, state, drive, updated_at, verify_requested_at, progress: { open: 0, running: 0, done: 0, total: 0, sections } })),
    ]);
    const lane = await loadLaneBoard("work", null);
    const overview = await loadOverview();
    const shown = lane.ok ? lane.value.etas!.projects : {};
    expect(Object.keys(shown)).toHaveLength(projects.length);
    expect(shown.building).toMatchObject({ kind: "clock", rest: { lo: 50, hi: 100 }, rough: true });
    expect(shown["by-hand"]).toMatchObject({ kind: "wait", waitsFor: "you to start the next section" });
    expect(shown.lost).toMatchObject({ kind: "wait", waitsFor: "you to retry or skip a section" });
    expect(shown.checked).toMatchObject({ kind: "wait", waitsFor: "the PM's final check" });
    expect(overview.ok && overview.value.etas!.projects).toEqual(shown);
  });

  it("AC-4.5 the boards of an older hub, without the facts of a finish, keep the jobs' ETAs and give no project one", async () => {
    answers["/v1/boards"] = () => Response.json([{ id: "shown", lane: "work", kind: "project", name: "shown", state: "active", progress: { open: 0, running: 0, done: 0, total: 0, sections: { done: 0, total: 2 } } }]);
    const r = await loadOverview();
    expect(r.ok && Object.keys(r.value.etas!.jobs).sort()).toEqual(["a", "p", "u"]);
    expect(r.ok && r.value.etas!.projects).toEqual({});
  });

  it("AC-4.5 the overview still loads when the ETAs do not", async () => {
    answers["/v1/jobs"] = () => Response.json({ error: "boom", detail: "" }, { status: 500 });
    const r = await loadOverview();
    expect(r.ok && r.value.etas).toBeUndefined();
    expect(r.ok && r.value.boards).toEqual([]);
  });

  it("AC-5.5 the older job page gets the same plan, and still loads when the job list does not", async () => {
    const r = await loadJobWithEta("a");
    expect(r.ok && r.value.eta).toMatchObject({ kind: "clock", runs: [RUN], rough: false });
    answers["/v1/jobs"] = () => Response.json({ error: "boom", detail: "" }, { status: 500 });
    answers["/v1/changes"] = () => Response.json({ seq: 99, changed: true });
    const alone = await loadJobWithEta("a");
    expect(alone.ok && alone.value.eta).toMatchObject({ kind: "clock", runs: [RUN] });
  });
});
