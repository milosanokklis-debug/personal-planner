// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDictation } from "@/components/work-mode/use-dictation";

type Res = { 0: { transcript: string }; length: 1; isFinal: boolean };
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: { resultIndex: number; results: Res[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  constructor() {
    FakeRecognition.last = this;
  }
}
const res = (transcript: string, isFinal: boolean): Res => ({ 0: { transcript }, length: 1, isFinal });
const w = window as unknown as Record<string, unknown>;

afterEach(() => {
  cleanup();
  delete w.SpeechRecognition;
  delete w.webkitSpeechRecognition;
  FakeRecognition.last = null;
});

function started(onFinal = vi.fn()) {
  w.webkitSpeechRecognition = FakeRecognition;
  const h = renderHook(() => useDictation(onFinal));
  act(() => h.result.current.start());
  return { ...h, onFinal, rec: FakeRecognition.last! };
}

describe("shared dictation hook", () => {
  it("AC-2.1 is unsupported without SpeechRecognition", () => {
    const { result } = renderHook(() => useDictation(() => {}));
    expect(result.current.supported).toBe(false);
    act(() => result.current.start());
    expect(result.current.listening).toBe(false);
  });

  it("AC-2.2 starts listening in the browser's language", () => {
    const { result, rec } = started();
    expect(result.current.supported).toBe(true);
    expect(result.current.listening).toBe(true);
    expect(rec.start).toHaveBeenCalledOnce();
    expect(rec.lang).toBe(navigator.language);
    expect(rec.interimResults).toBe(true);
  });

  it("AC-2.3 hands final phrases to onFinal, trimmed, and shows the phrase still heard as interim", () => {
    const { result, rec, onFinal } = started();
    act(() => rec.onresult!({ resultIndex: 0, results: [res("  per user  ", true), res("and then", false)] }));
    expect(onFinal).toHaveBeenCalledWith("per user");
    expect(result.current.interim).toBe("and then");
    act(() => rec.onresult!({ resultIndex: 1, results: [res("per user", true), res("and then more", true)] }));
    expect(onFinal).toHaveBeenLastCalledWith("and then more");
    expect(onFinal).toHaveBeenCalledTimes(2);
    expect(result.current.interim).toBe("");
  });

  it("AC-2.4 explains a refused microphone; an abort is no error", () => {
    const { result, rec } = started();
    act(() => rec.onerror!({ error: "aborted" }));
    expect(result.current.error).toBeNull();
    act(() => rec.onerror!({ error: "not-allowed" }));
    expect(result.current.error).toMatch(/Microphone access was refused/);
  });

  it("AC-2.5 Escape stops listening", () => {
    const { result, rec } = started();
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(rec.stop).toHaveBeenCalled();
    expect(result.current.listening).toBe(false);
  });

  it("AC-2.5 unmount stops the recogniser", () => {
    const { unmount, rec } = started();
    unmount();
    expect(rec.stop).toHaveBeenCalled();
  });

  it("AC-2.6 the concierge chat panel uses the shared hook, with no copy of its own", () => {
    const src = readFileSync("src/components/ops/chat-panel.tsx", "utf8");
    expect(src).toMatch(/from "@\/components\/work-mode\/use-dictation"/);
    expect(src).not.toMatch(/SpeechRecognition/);
  });
});
