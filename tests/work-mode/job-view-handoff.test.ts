import { describe, expect, it } from "vitest";
import type { Job } from "@ops-hub/client";
import { jobView } from "@/lib/ops/work-mode-board";

const AT = "2026-12-12T10:00:00.000Z";
const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
}) as Job;

describe("jobView handoff (hub v3.63)", () => {
  it.each(["awaiting_approval", "building", "done"])("a %s job carries its handoff and handoff_at", (state) => {
    const v = jobView(job({ state, handoff: "# H", handoff_at: AT }));
    expect([v.handoff, v.handoffAt]).toEqual(["# H", AT]);
  });

  it.each([null, "", undefined])("a draft with handoff %j maps to no handoff", (handoff) => {
    const v = jobView(job({ handoff, handoff_at: null }));
    expect([v.handoff, v.handoffAt]).toEqual([null, null]);
  });

  it("an older hub without handoff_at maps handoffAt to null", () => {
    expect(jobView(job({ state: "building", handoff: "# H" })).handoffAt).toBeNull();
  });
});
