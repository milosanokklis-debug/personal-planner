// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpokenReplies } from "@/components/voice/use-spoken-replies";

let synth: { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
let polls: unknown[][];
const spoken = () => synth.speak.mock.calls.map((c) => c[0].text);
const finish = () => act(() => synth.speak.mock.calls[synth.speak.mock.calls.length - 1][0].onend());
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(2100); });

beforeEach(() => {
  vi.useFakeTimers();
  synth = { speak: vi.fn(), cancel: vi.fn() };
  polls = [];
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", class { onend: (() => void) | null = null; constructor(public text: string) {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/ops/speak")) return new Response("", { status: 503 });
    const messages = polls.shift() ?? [];
    return new Response(JSON.stringify({ messages }));
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const owner = { seq: 5, role: "owner", kind: "text", body: { text: "hi" } };
const reply = (body: object) => ({ seq: 6, role: "assistant", kind: "text", body });

describe("useSpokenReplies", () => {
  it("speaks the first reply (spoken field wins), tracks speaking, and polls from the send seq", async () => {
    polls = [[owner], [owner, reply({ text: "Long body. Two. Three. Four.", spoken: "All fine." })]];
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("work", 4));
    await flush();
    expect(spoken()).toEqual([]);
    await flush();
    expect(spoken()).toEqual(["Work console: All fine."]);
    expect(result.current.speaking).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/ops/console/work?after=4");
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe("/api/ops/console/work?after=5");
    await finish();
    expect(result.current.speaking).toBe(false);
  });

  it("handles repeat that, read more and stop talking locally", async () => {
    polls = [[reply({ text: "A. B. C. D. E." })]];
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("hub", 0));
    await flush();
    await finish();
    expect(spoken()).toEqual(["Hub console: A. B. C. More on screen."]);
    expect(result.current.handleCommand("Repeat that.")).toBe(true);
    await flush();
    expect(spoken()[1]).toBe("Hub console: A. B. C. More on screen.");
    await finish();
    act(() => void result.current.handleCommand("read more"));
    await flush();
    expect(spoken()[2]).toBe("D. E.");
    synth.cancel.mockClear();
    act(() => void result.current.handleCommand("stop talking"));
    expect(synth.cancel).toHaveBeenCalled();
    expect(result.current.speaking).toBe(false);
    expect(result.current.handleCommand("send that")).toBe(false);
  });

  it("a send that lands after the screen is left is neither polled nor spoken", async () => {
    const { result, unmount } = renderHook(() => useSpokenReplies());
    unmount();
    await act(async () => {
      void result.current.watch("work", 4);
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stops polling after the timeout when no reply comes", async () => {
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("personal", 0));
    await act(async () => { await vi.advanceTimersByTimeAsync(130_000); });
    const n = vi.mocked(fetch).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(vi.mocked(fetch).mock.calls.length).toBe(n);
    expect(n).toBeGreaterThan(30);
    expect(spoken()).toEqual([]);
  });
});

describe("useSpokenReplies polling rules", () => {
  it("does not fetch while the tab is hidden", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("work", 0));
    await flush();
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("waits for the reply after an image message", async () => {
    polls = [[{ ...reply({ text: "The new page" }), attachments: [{ id: "a" }] }], [{ ...reply({ text: "It is done." }), seq: 7 }]];
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("work", 4));
    await flush();
    await flush();
    expect(spoken()).toEqual(["Work console: It is done."]);
  });

  it("skips status and tool messages as replies", async () => {
    polls = [[{ seq: 6, role: "assistant", kind: "status", body: { text: "Working." } }, { seq: 7, role: "assistant", kind: "tool", body: { text: "ls" } }, { seq: 8, role: "assistant", kind: "text", body: { text: "Real." } }]];
    const { result } = renderHook(() => useSpokenReplies());
    act(() => void result.current.watch("work", 5));
    await flush();
    expect(spoken()).toEqual(["Work console: Real."]);
  });
});
