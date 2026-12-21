// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSendKeyword, useDictation } from "@/components/work-mode/use-dictation";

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

  it("passes raw error codes to onError", () => {
    w.webkitSpeechRecognition = FakeRecognition;
    const onError = vi.fn();
    const { result } = renderHook(() => useDictation(() => {}, undefined, onError));
    act(() => result.current.start());
    act(() => FakeRecognition.last!.onerror!({ error: "not-allowed" }));
    expect(onError).toHaveBeenCalledWith("not-allowed");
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

describe("spoken send keyword", () => {
  it("parseSendKeyword strips the keyword at the end, any case, punctuation ignored", () => {
    expect(parseSendKeyword("hello send that")).toEqual({ text: "hello", send: true });
    expect(parseSendKeyword("hello, Send That!")).toEqual({ text: "hello", send: true });
    expect(parseSendKeyword("Enter That.")).toEqual({ text: "", send: true });
    expect(parseSendKeyword("send that")).toEqual({ text: "", send: true });
  });

  it("parseSendKeyword ignores a keyword mid-sentence or inside a word", () => {
    expect(parseSendKeyword("please send that to Bob")).toEqual({ text: "please send that to Bob", send: false });
    expect(parseSendKeyword("resend that")).toEqual({ text: "resend that", send: false });
  });

  function withSend() {
    w.webkitSpeechRecognition = FakeRecognition;
    const onFinal = vi.fn();
    const onSend = vi.fn();
    const h = renderHook(() => useDictation(onFinal, onSend));
    act(() => h.result.current.start());
    return { ...h, onFinal, onSend, rec: FakeRecognition.last! };
  }

  it("a final phrase ending in the keyword appends the rest, then sends once, and keeps listening", () => {
    const { result, rec, onFinal, onSend } = withSend();
    act(() => rec.onresult!({ resultIndex: 0, results: [res("hello send that", true)] }));
    expect(onFinal).toHaveBeenCalledWith("hello");
    expect(onSend).toHaveBeenCalledOnce();
    expect(onFinal.mock.invocationCallOrder[0]).toBeLessThan(onSend.mock.invocationCallOrder[0]);
    expect(result.current.listening).toBe(true);
  });

  it("both phrases send; the keyword alone appends nothing", () => {
    const { rec, onFinal, onSend } = withSend();
    act(() => rec.onresult!({ resultIndex: 0, results: [res("enter that", true)] }));
    expect(onSend).toHaveBeenCalledOnce();
    expect(onFinal).not.toHaveBeenCalled();
  });

  it("interim text never sends or appends", () => {
    const { rec, onFinal, onSend } = withSend();
    act(() => rec.onresult!({ resultIndex: 0, results: [res("hello send that", false)] }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onFinal).not.toHaveBeenCalled();
  });

  it("a mid-sentence keyword does not send, and without onSend the keyword stays in the text", () => {
    const { rec, onFinal, onSend } = withSend();
    act(() => rec.onresult!({ resultIndex: 0, results: [res("send that later", true)] }));
    expect(onFinal).toHaveBeenCalledWith("send that later");
    expect(onSend).not.toHaveBeenCalled();
    const plain = started();
    act(() => plain.rec.onresult!({ resultIndex: 0, results: [res("hello send that", true)] }));
    expect(plain.onFinal).toHaveBeenCalledWith("hello send that");
  });
});
