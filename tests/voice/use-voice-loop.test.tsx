// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceLoop } from "@/components/voice/use-voice-loop";

type Res = { 0: { transcript: string }; length: 1; isFinal: boolean };
class FakeRecognition {
  static all: FakeRecognition[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: { resultIndex: number; results: Res[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  constructor() {
    FakeRecognition.all.push(this);
  }
}
const w = window as unknown as Record<string, unknown>;
const last = () => FakeRecognition.all[FakeRecognition.all.length - 1];
const starts = () => FakeRecognition.all.length;
const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const say = (text: string) =>
  act(() => last().onresult!({ resultIndex: 0, results: [{ 0: { transcript: text }, length: 1, isFinal: true }] }));
const end = () => act(() => last().onend!());
const fail = (error: string) =>
  act(() => {
    last().onerror!({ error });
    last().onend!();
  });

const osc = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), frequency: { value: 0 } };
class FakeAudioContext {
  currentTime = 0;
  destination = {};
  createOscillator = () => osc;
  createGain = () => ({ gain: { value: 0 }, connect: vi.fn((x) => x) });
  close = vi.fn(async () => {});
}

beforeEach(() => {
  vi.useFakeTimers();
  w.webkitSpeechRecognition = FakeRecognition;
  osc.connect.mockImplementation(() => ({ connect: vi.fn() }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  delete w.webkitSpeechRecognition;
  delete w.AudioContext;
  FakeRecognition.all = [];
});

function loop() {
  const onSend = vi.fn();
  const h = renderHook((p: { speaking?: boolean }) => useVoiceLoop({ onSend, speaking: p.speaking }), {
    initialProps: { speaking: false },
  });
  act(() => h.result.current.setHandsFree(true));
  tick(0);
  return { ...h, onSend };
}

describe("useVoiceLoop restart and backoff", () => {
  it("starts on hands-free and restarts after each end with 250ms then 500ms backoff", () => {
    const { result } = loop();
    expect(result.current.supported).toBe(true);
    expect(result.current.state).toBe("listening");
    expect(starts()).toBe(1);
    end();
    tick(249);
    expect(starts()).toBe(1);
    tick(1);
    expect(starts()).toBe(2);
    end();
    tick(499);
    expect(starts()).toBe(2);
    tick(1);
    expect(starts()).toBe(3);
  });

  it("a final result resets the backoff to 250ms", () => {
    loop();
    end();
    tick(250);
    end();
    tick(500);
    say("hello");
    end();
    tick(250);
    expect(starts()).toBe(4);
  });

  it("no-speech restarts without counting as a failure", () => {
    const { result } = loop();
    for (let i = 0; i < 6; i++) {
      fail("no-speech");
      tick(5000);
    }
    expect(result.current.state).toBe("listening");
    expect(starts()).toBe(7);
  });

  it("5 failures in a row give 'stopped', and restart() listens again at once", () => {
    const { result } = loop();
    for (let i = 0; i < 5; i++) {
      fail("network");
      tick(5000);
    }
    expect(result.current.state).toBe("stopped");
    const n = starts();
    tick(10000);
    expect(starts()).toBe(n);
    act(() => result.current.restart());
    tick(0);
    expect(starts()).toBe(n + 1);
    expect(result.current.state).toBe("listening");
  });

  it("not-allowed stops the mic at once", () => {
    const { result } = loop();
    fail("not-allowed");
    tick(10000);
    expect(result.current.state).toBe("stopped");
    expect(starts()).toBe(1);
  });
});

describe("useVoiceLoop keywords", () => {
  it("'send that' emits the draft and the preceding text once, then clears the draft", () => {
    const { result, onSend } = loop();
    say("buy milk");
    expect(result.current.draft).toBe("buy milk");
    say("and eggs, Send That.");
    expect(onSend).toHaveBeenCalledOnce();
    expect(onSend).toHaveBeenCalledWith("buy milk and eggs");
    expect(result.current.draft).toBe("");
    say("enter that");
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("'scratch that' clears the draft and sends nothing", () => {
    const { result, onSend } = loop();
    say("wrong words");
    say("Scratch that!");
    expect(result.current.draft).toBe("");
    say("send that");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("'stop listening' turns hands-free off and does not restart", () => {
    const { result } = loop();
    say("stop listening");
    expect(result.current.handsFree).toBe(false);
    expect(result.current.state).toBe("off");
    expect(last().stop).toHaveBeenCalled();
    tick(10000);
    expect(starts()).toBe(1);
  });
});

describe("useVoiceLoop while the phone speaks", () => {
  it("speaking stops the mic with no restart, drops results, and resumes after", () => {
    const { result, rerender, onSend } = loop();
    rerender({ speaking: true });
    expect(last().stop).toHaveBeenCalled();
    expect(result.current.state).toBe("paused");
    tick(10000);
    expect(starts()).toBe(1);
    say("echo send that");
    expect(onSend).not.toHaveBeenCalled();
    expect(result.current.draft).toBe("");
    rerender({ speaking: false });
    tick(0);
    expect(starts()).toBe(2);
    expect(result.current.state).toBe("listening");
  });
});

describe("useVoiceLoop earcon", () => {
  it("beeps on send", () => {
    w.AudioContext = FakeAudioContext;
    loop();
    say("hello send that");
    expect(osc.start).toHaveBeenCalledOnce();
    expect(osc.stop).toHaveBeenCalledWith(0.15);
  });

  it("does not throw without AudioContext", () => {
    const { onSend } = loop();
    say("hello send that");
    expect(onSend).toHaveBeenCalledWith("hello");
  });
});
