import type { ClosedJob } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GROUPS, clearLaneMarks, fetchChecks, groupChecks, laneMarks, loadChecks, type ChecksData } from "@/lib/ops/checks";
import type { PersonClient } from "@/lib/ops/hub";
import { T0, T1, T2, check, closedJob, settled, todo } from "../fixtures/checks";

const HOUR = 3_600_000;
type Answers = { checks?: unknown[]; closed?: ClosedJob[]; todos?: unknown[]; settings?: object; fail?: { path: string; status: number } };
let answers: Answers;
let urls: URL[];

beforeEach(() => {
  answers = {};
  urls = [];
  clearLaneMarks();
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const url = new URL(String(u));
    urls.push(url);
    const path = url.pathname.replace("/v1", "");
    if (answers.fail?.path === path) return Response.json({ error: answers.fail.status === 404 ? "not_found" : "boom", detail: "" }, { status: answers.fail.status });
    const only = (rows: unknown[] = []) => rows.filter((r) => !url.searchParams.get("state") || (r as { state: string }).state === url.searchParams.get("state"));
    if (path === "/checks") return Response.json({ checks: only(answers.checks) });
    if (path === "/owner-todos") return Response.json({ todos: only(answers.todos) });
    if (path === "/jobs/closed") return Response.json({ jobs: answers.closed ?? [], next_cursor: null });
    if (path === "/settings") return Response.json(answers.settings ?? { taskmaster_daily: 24, secret_name: "never-shown" });
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const reads = (path: string) => urls.filter((u) => u.pathname === `/v1${path}`);
const ids = (d: ChecksData) => Object.fromEntries(GROUPS.map((g) => [g.key, d.groups[g.key].map((c) => c.jobId)]));

describe("the mark on a list", () => {
  it("needs the job's last check, waiting ones too, to confirm its present finish", async () => {
    answers.checks = [
      settled("ok", "confirmed"), settled("reopened", "confirmed"), settled("refinished", "confirmed"), settled("undated", "confirmed", { job_closed_at: null }),
      settled("regressed", "confirmed"), settled("regressed", "problems", { round: 2 }), settled("fixed", "problems"), settled("fixed", "confirmed", { round: 2 }),
      settled("cancelled", "confirmed"),
      settled("ticked", "confirmed"), check("ticked", { round: 2, state: "waiting" }), settled("retested", "confirmed"), check("retested", { round: 2, state: "checking" }),
    ];
    answers.closed = [closedJob("ok"), closedJob("refinished", T2), closedJob("undated", null), closedJob("regressed"), closedJob("fixed"), closedJob("cancelled", T0, { state: "cancelled" }), closedJob("ticked"), closedJob("retested")];
    const marks = await laneMarks("work");
    expect(marks.checked.sort()).toEqual(["fixed", "ok"]);
  });

  it("is not on a job with an open to-do, as the hub's own `checked`; that job waits for the owner", async () => {
    answers.checks = [settled("ok", "confirmed"), settled("asks-again", "confirmed")];
    answers.closed = [closedJob("ok"), closedJob("asks-again")];
    answers.todos = [todo("t1", "ok", { state: "done" }), todo("t2", "asks-again")];
    expect((await laneMarks("work")).checked).toEqual(["ok"]);
    const r = await loadChecks("work");
    expect(r.ok && r.value !== "hidden" && ids(r.value)).toMatchObject({ confirmed: ["ok"], waits_owner: ["asks-again"] });
    expect(r.ok && r.value !== "hidden" && r.value.groups.waits_owner[0].status).toBe("waits_owner");
  });

  it("reads the closed jobs since the oldest confirmed finish, and none when no check is confirmed", async () => {
    answers.checks = [settled("a", "confirmed", { job_closed_at: T1 }), settled("b", "confirmed", { job_closed_at: T0 }), settled("c", "problems", { job_closed_at: "2026-01-01T00:00:00.000Z" })];
    await laneMarks("work");
    expect(reads("/jobs/closed").map((u) => u.searchParams.get("since"))).toEqual([T0]);
    answers.checks = [settled("c", "problems")];
    await laneMarks("personal");
    expect(reads("/jobs/closed")).toHaveLength(1);
  });

  it("is read once a minute per lane, also when calls overlap, and again after a to-do was closed", async () => {
    vi.useFakeTimers({ now: Date.parse(T2) });
    answers.todos = [todo("t1", "a"), todo("t2", "a", { state: "done" })];
    const [a] = await Promise.all([laneMarks("work"), laneMarks("work")]);
    expect(a).toEqual({ nav: true, checked: [], openTodos: 1 });
    await laneMarks("work");
    expect(reads("/checks")).toHaveLength(1);
    await laneMarks("personal");
    expect(reads("/checks")).toHaveLength(2);
    vi.setSystemTime(Date.parse(T2) + 61_000);
    await laneMarks("work");
    expect(reads("/checks")).toHaveLength(3);
    clearLaneMarks();
    await laneMarks("work");
    expect(reads("/checks")).toHaveLength(4);
  });

  it("shows no mark and never throws when the hub fails, and hides the nav item on a hub without the routes", async () => {
    answers.fail = { path: "/checks", status: 500 };
    expect(await laneMarks("work")).toEqual({ nav: true, checked: [], openTodos: null });
    clearLaneMarks();
    answers.fail = { path: "/checks", status: 404 };
    expect(await laneMarks("work")).toEqual({ nav: false, checked: [], openTodos: null });
  });

  it("does not hold a page longer than two seconds", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const marks = laneMarks("work");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await marks).toEqual({ nav: true, checked: [], openTodos: null });
  });
});

describe("the six groups", () => {
  it("puts each job in one group, by its check of the highest round, newest first", () => {
    const at = (n: number) => new Date(Date.parse(T1) + n * HOUR).toISOString();
    const groups = groupChecks([
      check("wait-old", { state: "waiting", queued_at: at(1) }), check("wait-new", { state: "waiting", queued_at: at(2), reason: "The deploy is still running" }),
      settled("again", "confirmed"), check("again", { round: 2, state: "waiting", queued_at: at(3) }),
      check("busy", { state: "checking", claimed_at: at(1) }), settled("bad", "problems", { round: 2 }), settled("bad", "cannot_verify"),
      settled("asks", "waits_owner"), settled("unclear", "cannot_verify", { reason: "No test login" }), settled("good", "confirmed"), settled("reopened", "confirmed"),
    ], new Map([["again", T0], ["good", T0], ["bad", T0]]), []);
    expect(ids({ groups } as ChecksData)).toEqual({
      waiting: ["again", "wait-new", "wait-old"], checking: ["busy"], problems: ["bad"], waits_owner: ["asks"], cannot_verify: ["unclear"], confirmed: ["good"],
    });
    expect(groups.waiting[1]).toMatchObject({ reason: "The deploy is still running", at: at(2), jobTitle: "Job wait-new" });
    expect(groups.checking[0].at).toBe(at(1));
    expect(groups.problems[0].at).toBe(T1);
  });

  it("takes them from a fake client, one read of each list for the lane, without the fields the page does not show", async () => {
    const c = {
      listChecks: vi.fn(async () => ({ checks: [settled("good", "confirmed")] })), listOwnerTodos: vi.fn(async () => ({ todos: [todo("t1", "other")] })),
      closedJobs: vi.fn(async () => ({ jobs: [closedJob("good")], next_cursor: null })), getSettings: vi.fn(async () => ({ taskmaster_daily: 24, other: "never-shown" })),
    };
    const d = await fetchChecks(c as unknown as PersonClient, "work");
    expect(c.listChecks.mock.calls).toEqual([[{ lane: "work" }]]);
    expect(c.listOwnerTodos.mock.calls).toEqual([[{ lane: "work" }]]);
    expect(d.off).toBe(false);
    expect(ids(d).confirmed).toEqual(["good"]);
    expect(d.todos).toEqual([{ id: "t1", jobId: "other", jobTitle: "Job other", title: "Step t1", steps: expect.stringContaining("1. Open"), blocks: "Alerts are not sent", state: "open", closedAt: null }]);
    expect(JSON.stringify(d)).not.toMatch(/dev-secret-name|never-shown|fingerprint/);
  });

  it("says off when taskmaster_daily is 0, and not when an older hub has no such setting", async () => {
    answers.settings = { taskmaster_daily: 0 };
    expect(await loadChecks("work")).toMatchObject({ ok: true, value: { off: true } });
    answers.settings = {};
    expect(await loadChecks("work")).toMatchObject({ ok: true, value: { off: false } });
  });

  it("answers a 404 from an older hub as hidden, and any other failure as a failure", async () => {
    answers.fail = { path: "/checks", status: 404 };
    expect(await loadChecks("work")).toEqual({ ok: true, value: "hidden" });
    answers.fail = { path: "/checks", status: 500 };
    expect(await loadChecks("work")).toMatchObject({ ok: false, reason: "hub_error", status: 500 });
  });
});
