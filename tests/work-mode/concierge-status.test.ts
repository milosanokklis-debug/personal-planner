import { describe, expect, it } from "vitest";
import type { Job } from "@ops-hub/client";
import { summarizeStatus } from "@/lib/ops/concierge-status";
import type { LaneUsage } from "@/lib/ops/work-mode-usage";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX = /\b[0-9a-f]{7,}\b/i;
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter(Boolean).length;

const job = (over: Partial<Job>): Job => ({
  id: crypto.randomUUID(), lane: "work", repo: "o/r", path: ".", title: "A job", prompt: "p", idempotency_key: crypto.randomUUID(), state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: "2026-12-01T00:00:00Z", ...over,
});
const flag = (kind: "helpmee" | "question" | "stalled" | "devops") => ({ kind, reason: "r", set_by: "x", set_at: "2026-12-01T00:00:00Z", cleared_at: null }) as unknown as NonNullable<Job["flags"]>[number];
const usage = (cost: number) => ({ summaries: { 1: { totals: { cost_usd: cost } }, 7: null } }) as unknown as LaneUsage;
const ALL = ["personal", "work", "hub"] as const;

describe("summarizeStatus", () => {
  const jobs = [
    job({ title: "Fix login", state: "needs_answers" }),
    job({ title: "Fix logout", state: "needs_answers" }),
    job({ title: "Audit", lane: "hub", flags: [flag("helpmee")] }),
    job({ title: "Running one", lane: "personal", state: "building" }),
    job({ title: "Old", state: "done", flags: [flag("devops")] }),
  ];

  it("names both blocked lanes in at most 3 sentences with no ids; details list each job with a link", () => {
    const { spoken, details } = summarizeStatus(jobs, null, [...ALL]);
    expect(spoken).toMatch(/work/i);
    expect(spoken).toMatch(/hub/i);
    expect(sentences(spoken)).toBeLessThanOrEqual(3);
    expect(spoken).not.toMatch(UUID);
    expect(spoken).not.toMatch(HEX);
    const work = details.find((d) => d.lane === "work")!;
    expect(work.blockers.map((b) => b.title).sort()).toEqual(["Fix login", "Fix logout"]);
    expect(work.blockers[0].href).toMatch(/^\/ops\/work-mode\/job\//);
    expect(details.find((d) => d.lane === "hub")!.blockers[0]).toMatchObject({ title: "Audit", reason: "helpmee" });
    expect(details.find((d) => d.lane === "personal")!.running.map((r) => r.title)).toEqual(["Running one"]);
    expect(work.projects[0]).toMatchObject({ repo: "o/r", status: "needs_you" });
  });

  it("names the active projects of the asked lane by short repo name, and says so when there are none", () => {
    const two = [job({ repo: "o/planner", state: "building" }), job({ repo: "o/site", state: "needs_answers" })];
    const { spoken } = summarizeStatus(two, null, ["work"]);
    expect(spoken).toMatch(/planner/);
    expect(spoken).toMatch(/site/);
    expect(spoken).not.toMatch(/o\/planner|can't see/i);
    expect(sentences(spoken)).toBeLessThanOrEqual(3);
    expect(summarizeStatus(two, null, ["hub"]).spoken).toMatch(/no active projects/i);
  });

  it("only the named lanes, and the cost of today when usage is given", () => {
    const { spoken, details } = summarizeStatus(jobs, { personal: usage(1.234) }, ["personal"]);
    expect(details.map((d) => d.lane)).toEqual(["personal"]);
    expect(details[0].costUsd).toBe(1.234);
    expect(spoken).toMatch(/\$1\.23/);
    expect(spoken).not.toMatch(/hub|work/i);
    expect(sentences(spoken)).toBeLessThanOrEqual(3);
  });

  it("says so when nothing runs and nothing waits", () => {
    expect(summarizeStatus([], null, [...ALL]).spoken).toMatch(/nothing/i);
  });
});
