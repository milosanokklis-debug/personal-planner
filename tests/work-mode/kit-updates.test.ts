import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, DeviceUpdate, UpdateResult } from "@ops-hub/client";

// 514dc962 step 4: the latest kit update per device, from device_updates and done update commands.
const h = vi.hoisted(() => ({ client: {} as Record<string, ReturnType<typeof vi.fn>>, calls: 0 }));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>) => {
    h.calls++;
    return { ok: true, value: await fn(h.client) };
  },
}));

const result = (device: string, finished_at: string, over: Partial<UpdateResult> = {}): UpdateResult => ({
  command_id: null, trigger: "timer", device, status: "ok", started_at: finished_at, finished_at, repos: [], steps: [], summary: "ok: 4 current", ...over,
});
const row = (r: UpdateResult): DeviceUpdate => ({ id: 1, device_id: "d-" + r.device, device_name: r.device, received_at: r.finished_at, result: r });
const cmd = (r: UpdateResult | null, over: Partial<Command> = {}): Command => ({
  id: "c1", kind: "update", device_id: "d", device_name: r?.device ?? "x", state: "done", created_at: "", created_by: "", started_at: null, finished_at: r?.finished_at ?? null, result: r, ...over,
});

const dirty = result("agent@zeepo", "2026-12-09T22:10:00Z", {
  trigger: "command", status: "partial",
  repos: [{ name: "tool", path: "/home/agent/code/tool", before: "a", after: "a", result: "skipped_dirty", detail: "local changes", fix: "commit or stash the changes in /home/agent/code/tool" }],
});

beforeEach(() => {
  vi.resetModules();
  h.calls = 0;
  h.client = {
    listUpdates: vi.fn(async () => [row(result("agent@zeepo", "2026-12-09T21:56:00Z")), row(result("everydev@zeepo", "2026-12-01T10:00:00Z"))]),
    listCommands: vi.fn(async () => [
      cmd(dirty),
      cmd(result("agent@zeepo", "2026-12-09T23:00:00Z"), { kind: "sweep" }),
      cmd(null, { state: "running" }),
    ]),
  };
});

describe("latestKitUpdates (514dc962)", () => {
  it("test_514dc962 keeps the newest result per device from both tables", async () => {
    const { latestKitUpdates } = await import("@/lib/ops/kit-updates");
    const r = await latestKitUpdates("hub");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(h.client.listUpdates).toHaveBeenCalledWith({ lane: "hub" });
    expect(h.client.listCommands).toHaveBeenCalledWith({ lane: "hub" });
    expect(r.value.map((d) => d.device)).toEqual(["agent@zeepo", "everydev@zeepo"]);
    expect(r.value[0]).toMatchObject({ at: "2026-12-09T22:10:00Z", status: "partial" });
    expect(r.value[0].failure).toBe("/home/agent/code/tool skipped_dirty: local changes; fix: commit or stash the changes in /home/agent/code/tool");
    expect(r.value[1]).toEqual({ device: "everydev@zeepo", at: "2026-12-01T10:00:00Z", status: "ok", failure: null });
  });

  it("a failed step, else the summary, is the failure line; ok and skipped have none", async () => {
    h.client.listUpdates = vi.fn(async () => [
      row(result("a@x", "2026-12-09T10:00:00Z", { status: "failed", steps: [{ name: "install tool", result: "failed", detail: "exit 1" }] })),
      row(result("b@x", "2026-12-09T10:00:00Z", { status: "failed", summary: "failed: crashed in post: RuntimeError: boom" })),
      row(result("c@x", "2026-12-09T10:00:00Z", { status: "skipped", summary: "skipped: busy" })),
    ]);
    h.client.listCommands = vi.fn(async () => []);
    const { latestKitUpdates } = await import("@/lib/ops/kit-updates");
    const r = await latestKitUpdates("work");
    expect(r.ok && r.value.map((d) => d.failure)).toEqual(["step install tool failed: exit 1", "failed: crashed in post: RuntimeError: boom", null]);
  });

  it("caches the answer for 60 s per lane", async () => {
    const { latestKitUpdates } = await import("@/lib/ops/kit-updates");
    await latestKitUpdates("hub", 1_000);
    await latestKitUpdates("hub", 50_000);
    expect(h.calls).toBe(1);
    await latestKitUpdates("hub", 62_000);
    expect(h.calls).toBe(2);
  });

  it.each(["personal", "work", "hub"] as const)("test_a09ac6d9 the %s lane moves off the stale date once a newer result lands and the cache expires", async (lane) => {
    const stale = row(result("agent@zeepo", "2026-12-17T18:23:00Z"));
    h.client.listUpdates = vi.fn(async () => [stale]);
    h.client.listCommands = vi.fn(async () => []);
    const { latestKitUpdates } = await import("@/lib/ops/kit-updates");
    const at = async (now: number) => {
      const r = await latestKitUpdates(lane, now);
      return r.ok && r.value.map((d) => d.at);
    };
    expect(await at(1_000)).toEqual(["2026-12-17T18:23:00Z"]);
    h.client.listUpdates = vi.fn(async () => [row(result("agent@zeepo", "2026-12-21T20:03:35Z")), stale]);
    expect(await at(62_000)).toEqual(["2026-12-21T20:03:35Z"]);
    expect(h.client.listUpdates).toHaveBeenCalledWith({ lane });
  });

  it("formats a time in US Eastern time", async () => {
    const { formatEastern } = await import("@/lib/ops/kit-updates-shape");
    expect(formatEastern("2026-12-09T21:56:00Z")).toBe("Dec 9, 4:56 PM EST");
    expect(formatEastern("2026-07-04T16:05:00Z")).toBe("Jul 4, 12:05 PM EDT");
  });
});
