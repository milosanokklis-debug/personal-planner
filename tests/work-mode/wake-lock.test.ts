import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWakeLock } from "@/components/voice/wake-lock";

type Sentinel = { released: boolean; release: () => Promise<void>; onrelease?: () => void };

function setup(withWakeLock = true) {
  const sentinels: Sentinel[] = [];
  const request = vi.fn(async () => {
    const s: Sentinel = {
      released: false,
      release: async () => {
        s.released = true;
      },
    };
    sentinels.push(s);
    return s;
  });
  const listeners: Record<string, () => void> = {};
  const doc = { visibilityState: "visible", addEventListener: (t: string, fn: () => void) => (listeners[t] = fn), removeEventListener: vi.fn() };
  vi.stubGlobal("navigator", withWakeLock ? { wakeLock: { request } } : {});
  vi.stubGlobal("document", doc);
  return { sentinels, request, listeners, doc };
}

describe("wake lock helper", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("request acquires a sentinel and release releases it", async () => {
    const { sentinels, request } = setup();
    const lock = createWakeLock();
    await lock.request();
    expect(request).toHaveBeenCalledWith("screen");
    await lock.release();
    expect(sentinels[0].released).toBe(true);
  });

  it("re-requests on visible when wanted and the lock was released", async () => {
    const { sentinels, request, listeners } = setup();
    const lock = createWakeLock();
    await lock.request();
    sentinels[0].released = true;
    await listeners.visibilitychange();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not re-request after release()", async () => {
    const { request, listeners } = setup();
    const lock = createWakeLock();
    await lock.request();
    await lock.release();
    await listeners.visibilitychange?.();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("is a no-op without navigator.wakeLock", async () => {
    setup(false);
    const lock = createWakeLock();
    await expect(lock.request()).resolves.toBeUndefined();
    await expect(lock.release()).resolves.toBeUndefined();
  });

  it("never throws when the request is rejected", async () => {
    setup();
    vi.stubGlobal("navigator", { wakeLock: { request: async () => { throw new Error("denied"); } } });
    await expect(createWakeLock().request()).resolves.toBeUndefined();
  });
});
