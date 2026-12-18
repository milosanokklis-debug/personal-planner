import type { AdminHealth, Task } from "@ops-hub/client";
import { describe, expect, it } from "vitest";
import { deriveFeedHealth } from "@/lib/ops/feed-health";

type Feed = AdminHealth["feeds"][number];
const NOW = Date.parse("2026-12-18T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const feed = (name: string, lastOkHoursAgo: number | null, device = "pc-1"): Feed => ({
  device_id: device, device_name: device, feed: name, last_success_at: lastOkHoursAgo === null ? null : ago(lastOkHoursAgo),
  last_error_at: null, last_error: null, items: 1, updated_at: ago(0),
});

const task = (over: Partial<Task>): Task => ({
  id: "t", source: "canvas", source_id: "feed-health:2026-12-18T00:00:00Z", lane: "personal", kind: "personal", title: "Canvas failed",
  url: null, due_at: null, estimate_min: null, status: "open", important: true, meta: { feed_health: true }, ...over,
});

const row = (r: ReturnType<typeof deriveFeedHealth>, label: string) => r.rows.find((x) => x.label === label);

describe("deriveFeedHealth", () => {
  it("ok: canvas succeeded 2 h ago and no task: ok, card green", () => {
    const r = deriveFeedHealth([feed("canvas", 2), feed("email.school", 1)], [], NOW);
    expect(row(r, "Canvas")).toMatchObject({ status: "ok", lastOk: ago(2), task: null });
    expect(r.tone).toBe("green");
  });

  it("failing: an open canvas task shows its error, class and next step; card red", () => {
    const t = task({ meta: { feed_health: true, error_class: "signed_out", error: "Canvas shows a sign-in page", next_step: "Sign in to Canvas on zeepo" } });
    const r = deriveFeedHealth([feed("canvas", 2)], [t], NOW);
    expect(row(r, "Canvas")).toMatchObject({
      status: "failing",
      task: { errorClass: "signed_out", error: "Canvas shows a sign-in page", nextStep: "Sign in to Canvas on zeepo" },
    });
    expect(r.tone).toBe("red");
  });

  it("failing: the error falls back to the task title and is capped at 300 characters", () => {
    expect(row(deriveFeedHealth([], [task({ title: "Canvas failed: x" })], NOW), "Canvas")?.task?.error).toBe("Canvas failed: x");
    expect(row(deriveFeedHealth([], [task({ meta: { feed_health: true, error: "e".repeat(400) } })], NOW), "Canvas")?.task?.error).toHaveLength(300);
  });

  it("overdue: canvas 27 h ago and a mailbox 9 h ago are overdue; a mailbox 7 h ago is ok", () => {
    const r = deriveFeedHealth([feed("canvas", 27), feed("email.school", 9), feed("email.home", 7)], [], NOW);
    expect(row(r, "Canvas")?.status).toBe("overdue");
    expect(row(r, "school")?.status).toBe("overdue");
    expect(row(r, "home")?.status).toBe("ok");
    expect(r.tone).toBe("red");
  });

  it("no data: no feeds and no tasks: canvas and email rows are no_data, card muted", () => {
    const r = deriveFeedHealth([], [], NOW);
    expect(r.rows.map((x) => [x.label, x.status])).toEqual([["Canvas", "no_data"], ["Email (all mailboxes)", "no_data"]]);
    expect(r.tone).toBe("muted");
  });

  it("failing wins over overdue", () => {
    const r = deriveFeedHealth([feed("canvas", 40)], [task({})], NOW);
    expect(row(r, "Canvas")?.status).toBe("failing");
  });

  it("mailbox union: a task with meta.mailbox School matches feed email.school; a task-only mailbox gets its own row", () => {
    const t = task({ source: "gmail", source_id: "feed-health:School:x", meta: { feed_health: true, mailbox: "School", error_class: "auth_expired", error: "token expired" } });
    const t2 = task({ id: "t2", source: "gmail", source_id: "feed-health:work:x", meta: { feed_health: true, mailbox: "work", error: "gmail 403" } });
    const r = deriveFeedHealth([feed("canvas", 1), feed("email.school", 1)], [t, t2], NOW);
    expect(r.rows.map((x) => x.label)).toEqual(["Canvas", "School", "work"]);
    expect(row(r, "School")).toMatchObject({ status: "failing", lastOk: ago(1), task: { errorClass: "auth_expired" } });
    expect(row(r, "work")).toMatchObject({ status: "failing", lastOk: null });
  });

  it("fallback: only an aggregate email feed gives one Email (all mailboxes) row; a feed-less mailbox is not overdue", () => {
    const r = deriveFeedHealth([feed("canvas", 1), feed("email", 3)], [], NOW);
    expect(r.rows.map((x) => [x.label, x.status])).toEqual([["Canvas", "ok"], ["Email (all mailboxes)", "ok"]]);
    expect(r.tone).toBe("green");
  });

  it("the newest last_success_at across two devices is used", () => {
    const r = deriveFeedHealth([feed("canvas", 30, "pc-1"), feed("canvas", 2, "pc-2")], [], NOW);
    expect(row(r, "Canvas")).toMatchObject({ status: "ok", lastOk: ago(2) });
  });

  it("ignores tasks that are not feed health and feeds of other agents", () => {
    const r = deriveFeedHealth([feed("canvas", 1), feed("scholarships", 100)], [task({ source_id: "a1", meta: {} })], NOW);
    expect(r.rows.map((x) => [x.label, x.status])).toEqual([["Canvas", "ok"], ["Email (all mailboxes)", "no_data"]]);
    expect(r.tone).toBe("green");
  });
});
