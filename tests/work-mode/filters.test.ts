import { describe, expect, it } from "vitest";
import type { JobState } from "@/lib/ops/job-state";
import type { BoardJob } from "@/lib/ops/work-mode-board";
import { DEFAULT_FILTER, agentsOf, filterJobs, isLiveJob, stateGroup, type JobFilter } from "@/lib/ops/work-mode-filters";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const j = (id: string, state: JobState, over: Partial<BoardJob> = {}): BoardJob => ({
  id, title: id, repo: "o/r", relatedRepos: [], state, flags: [], openQuestions: 0, lastActivity: hoursAgo(1), ...over,
});
const ids = (jobs: BoardJob[]) => jobs.map((x) => x.id);
const f = (over: Partial<JobFilter>): JobFilter => ({ ...DEFAULT_FILTER, show: "all", ...over });

describe("filterJobs", () => {
  it("live keeps building and review, drops draft, done, failed and dead", () => {
    const jobs = (["building", "review", "draft", "done", "failed", "dead"] as JobState[]).map((s) => j(s, s));
    expect(ids(filterJobs(jobs, DEFAULT_FILTER, NOW))).toEqual(["building", "review"]);
    expect(filterJobs(jobs, f({}), NOW)).toHaveLength(6);
  });
  it("24h hides a job active 25h ago and keeps one 23h ago", () => {
    const jobs = [j("old", "building", { lastActivity: hoursAgo(25) }), j("new", "building", { lastActivity: hoursAgo(23) }), j("none", "building", { lastActivity: null })];
    expect(ids(filterJobs(jobs, f({ range: "24h" }), NOW))).toEqual(["new"]);
  });
  it("falls back to the last progress time", () => {
    const p = { text: "x", at: hoursAgo(2), step: null, of: null };
    expect(filterJobs([j("a", "building", { lastActivity: null, lastProgress: p })], f({ range: "24h" }), NOW)).toHaveLength(1);
  });
  it("custom from = to keeps that New York day only", () => {
    const jobs = [j("in", "building", { lastActivity: "2026-11-30T04:30:00Z" }), j("next", "building", { lastActivity: "2026-11-30T05:30:00Z" })];
    expect(ids(filterJobs(jobs, f({ range: "custom", from: "2026-11-29", to: "2026-11-29" }), NOW))).toEqual(["in"]);
    expect(ids(filterJobs(jobs, f({ range: "custom", from: "2026-11-30" }), NOW))).toEqual(["next"]);
  });
  it("state group needs_you", () => {
    const jobs = (["questions", "needs_answers", "awaiting_approval", "building"] as JobState[]).map((s) => j(s, s));
    expect(ids(filterJobs(jobs, f({ group: "needs_you" }), NOW))).toEqual(["questions", "needs_answers", "awaiting_approval"]);
  });
  it("cancelled is not live and has its own group", () => {
    expect(isLiveJob("cancelled")).toBe(false);
    expect(stateGroup("cancelled")).toBe("cancelled");
    const jobs = (["cancelled", "failed", "done"] as JobState[]).map((s) => j(s, s));
    expect(ids(filterJobs(jobs, f({ group: "cancelled" }), NOW))).toEqual(["cancelled"]);
    expect(ids(filterJobs(jobs, f({ group: "failed" }), NOW))).toEqual(["failed"]);
  });
  it("agent and none narrow; filters combine", () => {
    const jobs = [j("a", "building", { agent: "ui-builder" }), j("b", "done", { agent: "ui-builder" }), j("c", "building", { agent: null }), j("d", "building")];
    expect(ids(filterJobs(jobs, f({ agent: "ui-builder" }), NOW))).toEqual(["a", "b"]);
    expect(ids(filterJobs(jobs, f({ agent: "none" }), NOW))).toEqual(["c", "d"]);
    expect(ids(filterJobs(jobs, { ...DEFAULT_FILTER, agent: "ui-builder" }, NOW))).toEqual(["a"]);
    expect(agentsOf(jobs)).toEqual(["ui-builder"]);
  });
});
