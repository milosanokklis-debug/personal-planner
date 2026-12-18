import type { Task } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupWorkTasks, loadPersonalTasks } from "@/lib/ops/tasks";

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "personal", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});

let paths: string[] = [];
let down = false;
beforeEach(() => {
  Object.assign(process.env, ENV);
  paths = [];
  down = false;
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    paths.push(url.pathname + url.search);
    if (down) throw new TypeError("fetch failed");
    const status = url.searchParams.get("status");
    const lane = url.searchParams.get("lane");
    const all = [
      task({ id: `p-${status}`, lane: "personal", status: status as Task["status"] }),
      task({ id: `w-${status}`, lane: "work", status: status as Task["status"] }),
    ];
    return Response.json(lane ? all.filter((t) => t.lane === lane) : all);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("loadPersonalTasks", () => {
  it("asks /v1/tasks for lane=personal, open and in_progress, and returns only those", async () => {
    const r = await loadPersonalTasks();
    expect([...paths].sort()).toEqual(["/v1/tasks?status=in_progress&lane=personal", "/v1/tasks?status=open&lane=personal"]);
    expect(r).toEqual({ ok: true, value: [expect.objectContaining({ id: "p-open" }), expect.objectContaining({ id: "p-in_progress" })] });
  });

  it("the hub down is {ok:false, reason:unavailable}", async () => {
    down = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadPersonalTasks()).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("groupWorkTasks", () => {
  const tasks = [
    task({ id: "other", source: "manual", title: "Call mom" }),
    task({ id: "mail-late", source: "gmail", kind: "email", title: "Reply B", due_at: "2026-12-20T10:00:00Z" }),
    task({ id: "mail-early", source: "gmail", kind: "email", title: "Reply A", due_at: "2026-12-19T10:00:00Z" }),
    task({ id: "hw-undated", source: "canvas", kind: "homework", title: "Read ch. 3" }),
    task({ id: "hw-due", source: "canvas", kind: "homework", title: "Essay", due_at: "2026-12-21T10:00:00Z" }),
    task({ id: "hw-important", source: "canvas", kind: "homework", title: "Exam", due_at: "2026-12-30T10:00:00Z", important: true }),
    task({ id: "fh-id", source: "gmail", kind: "personal", title: "Gmail feed down", source_id: "feed-health:gmail", important: true }),
    task({ id: "fh-meta", source: "canvas", kind: "personal", title: "Canvas feed down", meta: { feed_health: true, error: "401" } }),
    task({ id: "hw-b", source: "canvas", kind: "homework", title: "B lab", due_at: "2026-12-21T10:00:00Z" }),
  ];

  it("returns Needs attention, Homework, Email, Other in that order, important first, then due (undated last), then title", () => {
    const g = groupWorkTasks(tasks);
    expect(g.map((x) => x.title)).toEqual(["Needs attention", "Homework", "Email", "Other"]);
    expect(g.map((x) => x.tasks.map((t) => t.id))).toEqual([
      ["fh-id", "fh-meta"],
      ["hw-important", "hw-b", "hw-due", "hw-undated"],
      ["mail-early", "mail-late"],
      ["other"],
    ]);
  });

  it("leaves out empty groups", () => {
    expect(groupWorkTasks([task({ id: "x", source: "gmail", kind: "email" })]).map((x) => x.title)).toEqual(["Email"]);
    expect(groupWorkTasks([])).toEqual([]);
  });
});
