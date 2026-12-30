import { describe, expect, it } from "vitest";
import type { JobHistoryItem } from "@ops-hub/client";
import { etaText, jobPlan, type EtaFacts } from "@/lib/ops/eta";
import type { Job, JobState } from "@/lib/ops/job-state";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const NY = "America/New_York";
const MIN = 60_000;
const at = (min: number) => new Date(NOW + min * MIN).toISOString();
const est = (min_minutes?: number, max_minutes?: number) => ({ bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, min_minutes, max_minutes });
const job = (over: Record<string, unknown> = {}) => ({
  id: "j1", lane: "work", repo: "o/app", title: "T", state: "building", attempts: 1, created_at: at(-600), priority: 2,
  estimate: est(30, 60), questions: [], flags: [], progress: [], scheduled: null, ...over,
}) as unknown as Job;
const started = (min: number) => ({ id: `s${min}`, at: at(min), text: "builder started on agent@zeepo (session x)" });
const past = (id: string, builder_minutes: number | null, repo = "o/app") => ({ id, repo, builder_minutes }) as unknown as JobHistoryItem;
const doneJob = (id: string, over: Record<string, unknown> = {}) => job({ id, state: "done", created_at: at(-9000), last_activity_at: at(-8000), ...over });
const facts = (over: Partial<EtaFacts> = {}): EtaFacts => ({ jobs: [], history: [], starts: {}, ...over });

const line = (j: Job, f: Partial<EtaFacts> = {}, o: { now?: number; zone?: string; full?: boolean } = {}) => {
  const plan = jobPlan(j, facts({ ...f, jobs: [j, ...(f.jobs ?? [])] }));
  return plan && etaText(plan, o.now ?? NOW, o.zone ?? NY, o.full).text;
};
const late = (j: Job, now = NOW) => etaText(jobPlan(j, facts({ jobs: [j] }))!, now, NY).late;

describe("a started job", () => {
  it("AC-3.1 finishes at its build start plus its range, in the picked zone", () => {
    const j = job({ progress: [started(-20)] });
    expect(line(j)).toBe("ETA ~3:10-3:40 PM EST");
    expect(line(j, {}, { zone: "Asia/Tokyo" })).toBe("ETA ~5:10-5:40 AM GMT+9");
    expect(late(j)).toBe(false);
  });

  it("AC-3.1 in review keeps the same finish; the old hub's states count as building too", () => {
    for (const state of ["review", "claimed", "running"]) expect(line(job({ state, progress: [started(-20)] })), state).toBe("ETA ~3:10-3:40 PM EST");
  });

  it("AC-3.1 a build claimed again counts from its newest start", () => {
    expect(line(job({ progress: [started(-300), started(-20)] }))).toBe("ETA ~3:10-3:40 PM EST");
  });

  it("AC-3.1 a start read apart from the list counts, unless the list has a newer one", () => {
    expect(line(job({ progress_truncated: true }), { starts: { j1: NOW - 20 * MIN } })).toBe("ETA ~3:10-3:40 PM EST");
    expect(line(job({ progress: [started(-10)] }), { starts: { j1: NOW - 200 * MIN } })).toBe("ETA ~3:20-3:50 PM EST");
  });

  it("AC-3.1 without a known start it is rough, from the newest known change", () => {
    expect(line(job({ created_at: at(-600), progress: [{ id: "a", at: at(-15), text: "approved by x" }] }))).toBe("Rough ETA ~3:15-3:45 PM EST");
  });

  it("AC-3.2 past its range it runs late, in whole steps of half the range's top from the build start", () => {
    const j = job({ progress: [started(-61)] });
    expect(line(j)).toBe("Running late · ETA ~3:29 PM EST");
    expect(late(j)).toBe(true);
    expect(line(j, {}, { now: NOW + 28 * MIN })).toBe("Running late · ETA ~3:29 PM EST");
    expect(line(j, {}, { now: NOW + 30 * MIN })).toBe("Running late · ETA ~3:59 PM EST");
  });

  it("AC-3.2 a late step is at least 15 minutes", () => {
    expect(line(job({ estimate: est(5, 10), progress: [started(-11)] }))).toBe("Running late · ETA ~3:14 PM EST");
  });

  it("AC-3.3 the same facts give the same ETA 10 minutes later", () => {
    const j = job({ progress: [started(-20)] });
    expect(line(j, {}, { now: NOW + 10 * MIN })).toBe(line(j));
  });

  it("AC-3.3 a new start or a new size changes it", () => {
    expect(line(job({ progress: [started(-20), started(-5)] }))).toBe("ETA ~3:25-3:55 PM EST");
    expect(line(job({ estimate: est(60, 90), progress: [started(-20)] }))).toBe("ETA ~3:40-4:10 PM EST");
  });
});

describe("a job that has not started", () => {
  it("AC-3.4 counts from its newest known change, never from now, and is rough", () => {
    for (const state of ["approved", "ready", "qualifying"]) {
      const j = job({ state, handoff_at: at(-10) });
      expect(line(j), state).toBe("Rough ETA ~3:20-3:50 PM EST");
      expect(line(j, {}, { now: NOW + 10 * MIN }), state).toBe("Rough ETA ~3:20-3:50 PM EST");
    }
  });

  it("AC-3.4 waits for the build ahead of it, then its own range", () => {
    const ahead = job({ id: "b", progress: [started(-20)] });
    expect(line(job({ state: "approved" }), { jobs: [ahead] })).toBe("Rough ETA ~3:40-4:40 PM EST");
  });

  it("AC-3.4 adds the approved jobs the hub claims first: lower priority number, then older", () => {
    const own = job({ state: "approved", handoff_at: at(0) });
    const other = (over: object) => job({ id: "b", state: "approved", estimate: est(10, 20), ...over });
    const alone = "Rough ETA ~3:30-4:00 PM EST";
    expect(line(own, { jobs: [other({ priority: 1, created_at: at(-1) })] })).toBe("Rough ETA ~3:40-4:20 PM EST");
    expect(line(own, { jobs: [other({ created_at: at(-601) })] })).toBe("Rough ETA ~3:40-4:20 PM EST");
    expect(line(own, { jobs: [other({ created_at: at(-1) })] })).toBe(alone);
    expect(line(own, { jobs: [other({ priority: 3, created_at: at(-900) })] })).toBe(alone);
    expect(line(own, { jobs: [other({ repo: "o/other", priority: 0 })] })).toBe(alone);
  });

  it("AC-8.1 counts the jobs ahead in the hub's queue order: the risen level, then restarted jobs, then age", () => {
    const own = job({ state: "approved", handoff_at: at(0), queue_priority: 2, queue_restarted: 0 });
    const other = (over: object) => job({ id: "b", state: "approved", estimate: est(10, 20), queue_priority: 2, queue_restarted: 0, created_at: at(-1), ...over });
    const alone = "Rough ETA ~3:30-4:00 PM EST";
    const behind = "Rough ETA ~3:40-4:20 PM EST";
    expect(line(own, { jobs: [other({ priority: 3, queue_priority: 1 })] })).toBe(behind);
    expect(line({ ...own, priority: 3, queue_priority: 1 }, { jobs: [other({ created_at: at(-900) })] })).toBe(alone);
    expect(line(own, { jobs: [other({ queue_restarted: 1 })] })).toBe(behind);
    expect(line({ ...own, queue_restarted: 1 }, { jobs: [other({ created_at: at(-900) })] })).toBe(alone);
    expect(line(own, { jobs: [other({ priority: 3, queue_priority: 3, queue_restarted: 1 })] })).toBe(alone);
  });

  it("AC-3.4 a job of the same repo that just finished moves the start", () => {
    expect(line(job({ state: "approved" }), { jobs: [doneJob("d", { last_activity_at: at(-5) })] })).toBe("Rough ETA ~3:25-3:55 PM EST");
  });

  it("AC-3.4 still not started past its range: the same late step", () => {
    expect(line(job({ state: "approved", handoff_at: at(-61) }))).toBe("Running late · rough ETA ~3:29 PM EST");
  });

  it("AC-3.5 a scheduled job counts from its scheduled time", () => {
    const scheduled = { start_at: at(120), after_job_id: null, after_delay_min: null, trigger_failed: false, released_at: null, due_at: at(120) };
    expect(line(job({ state: "draft", scheduled }))).toBe("Rough ETA ~5:30-6:00 PM EST");
  });

  it("AC-3.5 a job that follows another has no time until that one ends", () => {
    const scheduled = { start_at: null, after_job_id: "x", after_delay_min: 0, trigger_failed: false, released_at: null, due_at: null };
    expect(line(job({ state: "draft", scheduled }))).toBe("~30-60 min left · waits for the job it follows");
    expect(line(job({ state: "draft", scheduled: { ...scheduled, trigger_failed: true } }))).toBe("~30-60 min left · waits for you: the job it follows failed");
  });
});

describe("a job that waits or stopped shows no clock time", () => {
  const ask = (over: object) => ({ id: "q", text: "?", asked_at: at(-10), answer: null, answered_at: null, audience: "owner", ...over });

  it.each([
    ["awaiting_approval", {}, "your approval"],
    ["needs_answers", { questions: [ask({})] }, "your answer"],
    ["questions", { questions: [ask({})] }, "your answer"],
    ["needs_answers", { questions: [ask({ audience: "steven" })] }, "an answer from the PM"],
    ["failed", {}, "a retry"],
    ["draft", {}, "you to submit it"],
  ])("AC-3.6 %s %o: time left and what it waits for", (state, over, waits) => {
    expect(line(job({ state, ...over }))).toBe(`~30-60 min left · waits for ${waits}`);
  });

  it("AC-3.6 a build that asked keeps the time it had left when it asked", () => {
    const j = job({ state: "needs_answers", questions: [ask({})], progress: [started(-30)] });
    expect(line(j)).toBe("~10-40 min left · waits for your answer");
    expect(line(j, {}, { now: NOW + 500 * MIN })).toBe("~10-40 min left · waits for your answer");
  });

  it("AC-3.6 a build with a HELPMEE or a question for the owner waits, whatever its state", () => {
    const flag = { id: "f", kind: "helpmee", reason: "r", set_at: at(-10), cleared_at: null };
    expect(line(job({ progress: [started(-30)], flags: [flag] }))).toBe("~10-40 min left · waits for your help");
    expect(line(job({ progress: [started(-30)], flags: [{ ...flag, cleared_at: at(-5) }] }))).toBe("ETA ~3:00-3:30 PM EST");
    expect(line(job({ progress: [started(-30)], questions: [ask({})] }))).toBe("~10-40 min left · waits for your answer");
    expect(line(job({ progress: [started(-30)], questions: [ask({ audience: "steven" })] }))).toBe("ETA ~3:00-3:30 PM EST");
  });

  it("AC-3.6 a state this version does not know still says what it waits for", () => {
    expect(line(job({ state: "paused" }))).toBe("~30-60 min left · waits for you to resume it");
    expect(line(job({ state: "brand_new" }))).toBe("~30-60 min left · waits for the hub (brand_new)");
  });
});

describe("a job that is not sized", () => {
  const history = [10, 20, 30, 40, 50].map((m, i) => past(`h${i}`, m));
  const jobs = history.map((h) => doneJob(h.id));
  const j = job({ estimate: null, progress: [started(-5)] });

  it("AC-3.7 uses the middle half of the same repo's finished jobs, rough", () => {
    expect(line(j, { history, jobs })).toBe("Rough ETA ~3:15-3:35 PM EST");
    expect(line(job({ estimate: est(), progress: [started(-5)] }), { history, jobs })).toBe("Rough ETA ~3:15-3:35 PM EST");
  });

  it("AC-3.7 fewer than 3 in the repo: the whole lane's, never another lane's", () => {
    const two = [past("h0", 10), past("h1", 10), past("w1", 100, "o/b"), past("w2", 100, "o/b"), past("w3", 100, "o/b"), past("p1", 9000, "o/c"), past("p2", 9000, "o/c"), past("p3", 9000, "o/c")];
    const lanes = two.map((h) => doneJob(h.id, { repo: h.repo, lane: h.id.startsWith("p") ? "personal" : "work" }));
    expect(line(j, { history: two, jobs: lanes })).toBe("Rough ETA ~3:05-4:35 PM EST");
  });

  it("AC-3.7 jobs whose runs are pruned do not count", () => {
    const pruned = [past("h0", null), past("h1", null), past("h2", null)];
    expect(line(j, { history: pruned, jobs: pruned.map((h) => doneJob(h.id)) })).toBe("No ETA yet · not sized, no history");
  });

  it("AC-3.7 no history: says so, and still names what it waits for", () => {
    expect(line(j)).toBe("No ETA yet · not sized, no history");
    expect(line(job({ estimate: null, state: "awaiting_approval" }))).toBe("Not sized yet · waits for your approval");
  });
});

describe("the words", () => {
  it("AC-3.8 closed jobs have no ETA; every other state has a line", () => {
    const open: Record<Exclude<JobState, "done" | "dead" | "cancelled">, true> = {
      ready: true, claimed: true, questions: true, running: true, review: true, failed: true, draft: true, qualifying: true,
      needs_answers: true, awaiting_approval: true, approved: true, building: true,
    };
    for (const state of ["done", "dead", "cancelled"]) expect(line(job({ state })), state).toBeNull();
    for (const state of Object.keys(open)) expect(line(job({ state })), state).toMatch(/ETA ~|left · waits for/);
  });

  it("AC-3.9 a finish on another day shows the date", () => {
    const late = Date.parse("2026-12-05T04:30:00.000Z");
    const j = job({ progress: [{ ...started(0), at: new Date(late).toISOString() }] });
    expect(line(j, {}, { now: late })).toBe("ETA ~Dec 5, 12:00-12:30 AM EST");
    expect(line(job({ estimate: est(15, 45), progress: j.progress }), {}, { now: late })).toBe("ETA ~11:45 PM-Dec 5, 12:15 AM EST");
  });

  it("AC-3.9 noon writes both halves of the day; one minute writes one time", () => {
    const noon = Date.parse("2026-12-04T16:30:00.000Z");
    const progress = [{ ...started(0), at: new Date(noon).toISOString() }];
    expect(line(job({ estimate: est(20, 40), progress }), {}, { now: noon })).toBe("ETA ~11:50 AM-12:10 PM EST");
    expect(line(job({ estimate: est(30, 30), progress }), {}, { now: noon })).toBe("ETA ~12:00 PM EST");
  });

  it("AC-3.9 a range across a clock change names both", () => {
    const night = Date.parse("2026-11-01T05:30:00.000Z");
    const j = job({ progress: [{ ...started(0), at: new Date(night).toISOString() }] });
    expect(line(j, {}, { now: night })).toBe("ETA ~1:00-1:30 AM EST");
    expect(line(job({ estimate: est(15, 45), progress: j.progress }), {}, { now: night })).toBe("ETA ~1:45 AM EDT-1:15 AM EST");
  });

  it("AC-3.9 two hours and more read in hours", () => {
    expect(line(job({ state: "awaiting_approval", estimate: est(90, 180) }))).toBe("~1.5-3 h left · waits for your approval");
  });

  it("AC-3.10 the full form adds what it is based on", () => {
    expect(line(job({ progress: [started(-20)] }), {}, { full: true })).toBe("ETA ~3:10-3:40 PM EST · sized at 30-60 min");
    const history = [10, 20, 30].map((m, i) => past(`h${i}`, m));
    expect(line(job({ estimate: null, progress: [started(-5)] }), { history, jobs: history.map((h) => doneJob(h.id)) }, { full: true }))
      .toBe("Rough ETA ~3:10-3:20 PM EST · not sized, like the last 3 jobs of this repo");
    expect(line(job({ state: "approved", handoff_at: at(0) }), { jobs: [job({ id: "b", state: "approved", priority: 0 })] }, { full: true }))
      .toBe("Rough ETA ~4:00-5:00 PM EST · sized at 30-60 min, 1 job ahead");
  });
});
