// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_START_KEY } from "@/components/voice/hands-free-setting";
import { VoiceScreen } from "@/components/voice/voice-screen";

const nav = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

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
const say = (text: string) =>
  act(() => last().onresult!({ resultIndex: 0, results: [{ 0: { transcript: text }, length: 1, isFinal: true }] }));
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

let synth: { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
let wakeRequest: ReturnType<typeof vi.fn>;
let wakeRelease: ReturnType<typeof vi.fn>;
let standalone = false;

beforeEach(() => {
  vi.useFakeTimers();
  nav.push.mockClear();
  w.webkitSpeechRecognition = FakeRecognition;
  synth = { speak: vi.fn(), cancel: vi.fn() };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", class { onend: (() => void) | null = null; constructor(public text: string) {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/ops/speak")) return new Response("", { status: 503 });
    if (url.endsWith("/messages")) return new Response(JSON.stringify({ seq: 7 }), { status: 201 });
    return new Response(JSON.stringify({ messages: [] }));
  }));
  wakeRelease = vi.fn(async () => {});
  wakeRequest = vi.fn(async () => ({ released: false, release: wakeRelease }));
  Object.defineProperty(navigator, "wakeLock", { value: { request: wakeRequest }, configurable: true });
  standalone = false;
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: standalone && q === "(display-mode: standalone)" })));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete w.webkitSpeechRecognition;
  FakeRecognition.all = [];
  localStorage.clear();
});

const status = () => screen.getByRole("status").textContent;
const lane = () => screen.getByTestId("voice-lane").textContent;
const toggle = () => screen.getByRole("checkbox", { name: /hands-free/i });
const autoStart = () => screen.getByRole("checkbox", { name: /home screen/i });

async function on() {
  render(<VoiceScreen />);
  fireEvent.click(toggle());
  await flush();
}

describe("VoiceScreen", () => {
  it("is off by default and shows the default lane", () => {
    render(<VoiceScreen />);
    expect((toggle() as HTMLInputElement).checked).toBe(false);
    expect(status()).toBe("Hands-free off");
    expect(lane()).toContain("Personal console");
    expect(wakeRequest).not.toHaveBeenCalled();
  });

  it("d1a96931 links to work mode, the way into the rest of the hub", () => {
    render(<VoiceScreen />);
    expect(screen.getByRole("link", { name: "Open work mode" }).getAttribute("href")).toBe("/ops/work-mode");
  });

  it("toggle on listens and holds the wake lock; off releases it", async () => {
    await on();
    expect(status()).toBe("Listening");
    expect(wakeRequest).toHaveBeenCalledWith("screen");
    fireEvent.click(toggle());
    await flush();
    expect(status()).toBe("Hands-free off");
    expect(wakeRelease).toHaveBeenCalled();
  });

  it("shows the heard draft", async () => {
    await on();
    say("buy milk");
    expect(status()).toBe('Heard "buy milk"');
  });

  it("sends 'work: do X' to the work lane and shows Sending to work", async () => {
    await on();
    say("work: do X send that");
    await flush();
    expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/ops/console/work/messages", expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "do X" }) }));
    expect(status()).toBe("Sending to work");
    expect(lane()).toContain("Work console");
    await flush(2100);
    expect(vi.mocked(fetch).mock.calls.some(([u]) => u === "/api/ops/console/work?after=7")).toBe(true);
  });

  it("'switch to hub' changes the lane without sending", async () => {
    await on();
    say("switch to hub send that");
    await flush();
    expect(lane()).toContain("Hub console");
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/messages"))).toBe(false);
  });

  it.each(["back to concierge", "Back to the concierge.", "concierge, take over"])("'%s' opens the Concierge and posts nothing", async (phrase) => {
    await on();
    say("switch to work send that");
    await flush();
    act(() => synth.speak.mock.calls[0][0].onend());
    await flush();
    say("what failed");
    say(phrase);
    await flush();
    expect(nav.push.mock.calls).toEqual([["/ops/work-mode/concierge"]]);
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/messages"))).toBe(false);
  });

  it("a lane named before the phrase opens the Concierge too", async () => {
    await on();
    say("on work back to concierge send that");
    await flush();
    expect(nav.push.mock.calls).toEqual([["/ops/work-mode/concierge"]]);
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/messages"))).toBe(false);
  });

  it("speech that only mentions the concierge still goes to the lane", async () => {
    await on();
    say("ask when we go back to concierge mode send that");
    await flush();
    expect(nav.push).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/messages"))).toBe(true);
  });

  it("mic stopped shows Mic stopped and a restart button", async () => {
    await on();
    act(() => {
      last().onerror!({ error: "not-allowed" });
      last().onend!();
    });
    expect(status()).toContain("Mic stopped");
    fireEvent.click(screen.getByRole("button", { name: /restart/i }));
    await flush();
    expect(status()).toBe("Listening");
  });

  it("shows Speaking while a reply is read", async () => {
    await on();
    say("which lane send that");
    await flush();
    expect(status()).toBe("Speaking");
    expect(synth.speak.mock.calls[0][0].text).toBe("Personal console");
    act(() => synth.speak.mock.calls[0][0].onend());
    await flush();
    expect(status()).toBe("Listening");
  });

  it("persists the auto-start box and auto-starts when standalone", async () => {
    render(<VoiceScreen />);
    fireEvent.click(autoStart());
    expect(localStorage.getItem(AUTO_START_KEY)).toBe("on");
    cleanup();
    standalone = true;
    render(<VoiceScreen />);
    await flush();
    expect((autoStart() as HTMLInputElement).checked).toBe(true);
    expect((toggle() as HTMLInputElement).checked).toBe(true);
    expect(status()).toBe("Listening");
  });

  it("does not auto-start in a browser tab", async () => {
    localStorage.setItem(AUTO_START_KEY, "on");
    render(<VoiceScreen />);
    await flush();
    expect(status()).toBe("Hands-free off");
  });
});
