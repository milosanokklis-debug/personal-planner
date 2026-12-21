import { describe, expect, it } from "vitest";
import type { Job } from "@ops-hub/client";
import { buildBoard } from "@/lib/ops/work-mode-board";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";

// 514dc962 step 6: a leftover `update notices:` draft (kit update passes no longer post them) is never shown.
const NOW = Date.parse("2026-12-09T22:00:00Z");
const helpmee = { id: "f", job_id: "x", kind: "helpmee" as const, reason: "Kit update started on everydev@zeepo (trigger manual)", set_by: "device:d", set_at: "2026-12-09T21:00:00Z", cleared_at: null, cleared_by: null };
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "hub", repo: "milosanokklis-debug/ops-controller", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [helpmee], last_activity_at: "2026-12-09T21:00:00Z", ...over,
});
const JOBS = [job({ id: "notice", title: "update notices: everydev@zeepo" }), job({ id: "fix", title: "update: x needs attention" })];

describe("leftover update notices (514dc962)", () => {
  it("test_514dc962 buildBoard and buildDashboard drop the notice and keep the attention job", () => {
    const board = buildBoard(JOBS, "hub", [], null);
    expect(board.repos.flatMap((r) => r.jobs.map((j) => j.id))).toEqual(["fix"]);
    const d = buildDashboard(JOBS, "hub", NOW);
    expect(d.stats).toMatchObject({ total: 1, open: 1, helpmee: 1 });
    expect(d.needsYou.map((j) => j.id)).toEqual(["fix"]);
    expect(d.repos[0].jobs).toBe(1);
  });
});
