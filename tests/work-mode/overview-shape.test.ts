import type { BoardOverview } from "@ops-hub/client";
import { describe, expect, it } from "vitest";
import { overviewGroups, planToApprove } from "@/lib/ops/overview-shape";

const NONE = { questions: 0, helpmee: 0, approvals: 0, items: [] };
const board = (id: string, o: Partial<BoardOverview> = {}): BoardOverview => ({
  id, lane: "work", kind: "project", name: id, mode: "managed", goal: null, state: "active", pm: null, needs_owner: NONE,
  progress: { open: 0, running: 0, done: 0, total: 0, sections: { done: 0, total: 2 } }, ...o,
});
const running = { progress: { open: 1, running: 1, done: 0, total: 1, sections: { done: 0, total: 2 } } };
const ids = (boards: BoardOverview[]) => overviewGroups(boards).map((g) => [g.key, g.boards.map((b) => b.id)]);

describe("overviewGroups", () => {
  it("puts boards that need the owner first, then running ones, then the rest, each once and in the hub's order", () => {
    expect(ids([
      board("idle"), board("runs", running), board("asks", { needs_owner: { ...NONE, questions: 1 } }), board("std", { kind: "standing", lane: "hub", mode: null, state: null }),
      board("stuck", { ...running, needs_owner: { ...NONE, helpmee: 1 } }), board("approve", { lane: "personal", needs_owner: { ...NONE, approvals: 1 } }), board("plan", { state: "planning" }),
    ])).toEqual([["needs", ["asks", "stuck", "approve", "plan"]], ["running", ["runs"]], ["rest", ["idle", "std"]]]);
  });

  it("leaves out an empty group", () => {
    expect(ids([board("idle")])).toEqual([["rest", ["idle"]]]);
    expect(ids([])).toEqual([]);
  });
});

describe("planToApprove", () => {
  it("is a managed project in planning that has sections", () => {
    expect(planToApprove(board("a", { state: "planning" }))).toBe(true);
    expect(planToApprove(board("a"))).toBe(false);
    expect(planToApprove(board("a", { state: "planning", mode: "classic" }))).toBe(false);
    expect(planToApprove(board("a", { state: "planning", progress: { open: 0, running: 0, done: 0, total: 0, sections: { done: 0, total: 0 } } }))).toBe(false);
    expect(planToApprove(board("a", { state: "planning", progress: { open: 0, running: 0, done: 0, total: 0 } }))).toBe(false);
  });
});
