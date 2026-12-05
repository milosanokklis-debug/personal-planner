// @vitest-environment jsdom
// Resource budget: a poller makes no request while the tab is hidden, refreshes once when it shows again, and backs
// off (2x per failure, up to 5 min) while the route fails or answers 503 (the hub's D1 quota).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePoll } from "@/components/ops/use-poll";

const MS = 1_000;
let hidden = false;
const fetchMock = vi.fn();

function setHidden(h: boolean) {
  hidden = h;
  document.dispatchEvent(new Event("visibilitychange"));
}
const ok = () => new Response(JSON.stringify({ v: 1 }), { status: 200 });
const quota = () => new Response("{}", { status: 503 });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("usePoll budget", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    fetchMock.mockReset().mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("makes no request while hidden and one as soon as the tab shows", async () => {
    hidden = true;
    renderHook(() => usePoll("/api/x", "v", 0, MS));
    await tick(10 * MS);
    expect(fetchMock).toHaveBeenCalledTimes(0);
    await act(async () => setHidden(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits twice the interval after a 503 and resets after a success", async () => {
    fetchMock.mockImplementationOnce(async () => quota());
    renderHook(() => usePoll("/api/x", "v", 0, MS));
    await tick(MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await tick(MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("doubles up to 5 minutes while the route keeps failing", async () => {
    fetchMock.mockImplementation(async () => { throw new Error("offline"); });
    renderHook(() => usePoll("/api/x", "v", 0, 60_000));
    for (const wait of [60_000, 120_000, 240_000, 300_000, 300_000]) {
      const before = fetchMock.mock.calls.length;
      await tick(wait - 1);
      expect(fetchMock.mock.calls.length).toBe(before);
      await tick(1);
      expect(fetchMock.mock.calls.length).toBe(before + 1);
    }
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** The text of each setInterval(...) call, by paren balance. */
function intervalCalls(src: string): string[] {
  const out: string[] = [];
  for (let i = src.indexOf("setInterval("); i >= 0; i = src.indexOf("setInterval(", i + 1)) {
    let depth = 0;
    let j = i + "setInterval".length;
    do {
      if (src[j] === "(") depth++;
      else if (src[j] === ")") depth--;
      j++;
    } while (depth > 0 && j < src.length);
    out.push(src.slice(i, j));
  }
  return out;
}

describe("pollers use the hook", () => {
  it("no setInterval under src/components fetches (or reloads) outside use-poll", () => {
    const root = join(process.cwd(), "src/components");
    const hits = files(root)
      .filter((f) => !f.endsWith(join("ops", "use-poll.ts")))
      .flatMap((f) => intervalCalls(readFileSync(f, "utf8")).filter((c) => /\b(fetch|reload)\(/.test(c)).map(() => f.slice(root.length + 1)));
    expect(hits).toEqual([]);
  });
});
