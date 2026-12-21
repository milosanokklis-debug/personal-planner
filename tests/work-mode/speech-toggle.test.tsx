// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpeech } from "@/components/work-mode/use-speech";

let synth: { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
beforeEach(() => {
  localStorage.clear();
  synth = { speak: vi.fn(), cancel: vi.fn() };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "speech_unavailable" }), { status: 503 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useSpeech", () => {
  it("is on by default and falls back to the browser voice when the speak route is 503", async () => {
    const { result } = renderHook(() => useSpeech());
    expect(result.current.enabled).toBe(true);
    await act(() => result.current.speak("Done."));
    await waitFor(() => expect(synth.speak).toHaveBeenCalledTimes(1));
    expect(synth.speak.mock.calls[0][0].text).toBe("Done.");
    expect(fetch).toHaveBeenCalledWith("/api/ops/speak", expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "Done." }) }));
  });

  it("turning it off cancels speech at once, later speak calls do nothing, and it stays off after a remount", async () => {
    const { result, unmount } = renderHook(() => useSpeech());
    act(() => result.current.setEnabled(false));
    expect(synth.cancel).toHaveBeenCalled();
    await act(() => result.current.speak("Hello."));
    expect(fetch).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
    unmount();
    expect(localStorage.getItem("wm_concierge_speech")).toBe("off");
    const again = renderHook(() => useSpeech());
    expect(again.result.current.enabled).toBe(false);
    act(() => again.result.current.setEnabled(true));
    expect(localStorage.getItem("wm_concierge_speech")).toBe("on");
  });
});

describe("playSpeech untilEnd / stopSpeech", () => {
  it("resolves only after the utterance ends, and stopSpeech cancels", async () => {
    const { playSpeech, stopSpeech } = await import("@/components/work-mode/use-speech");
    let settled = false;
    const p = playSpeech("Hi.", { untilEnd: true }).then(() => (settled = true));
    await waitFor(() => expect(synth.speak).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(settled).toBe(false);
    synth.speak.mock.calls[0][0].onend();
    await p;
    expect(settled).toBe(true);
    synth.cancel.mockClear();
    stopSpeech();
    expect(synth.cancel).toHaveBeenCalled();
  });
});
