// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ push: vi.fn(), pathname: "/ops/work-mode/work/acme~api" }));
vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: vi.fn() }),
}));

import { AgentPanel } from "@/components/work-mode/agent-panel";

type Posted = { url: string; body: Record<string, unknown> };
let posted: Posted[] = [];
let gets: string[] = [];

/** A fake SpeechRecognition: tests drive its events. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  start() {
    this.started = true;
    FakeRecognition.last = this;
  }
  stop() {
    this.started = false;
    this.onend?.();
  }
}
const result = (transcript: string, isFinal: boolean) => Object.assign([{ transcript }], { isFinal });

beforeEach(() => {
  posted = [];
  gets = [];
  h.push.mockReset();
  h.pathname = "/ops/work-mode/work/acme~api";
  FakeRecognition.last = null;
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posted.push({ url: u, body });
      return ok({ message: { ...body, state: "queued", reply: null, created_at: "2026-11-27T12:00:00Z", sent_at: null, last_error: null, project: body.project ?? null } }, 202);
    }
    gets.push(u);
    return ok({ configured: true, messages: [] });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
});

const panel = (lane: "work" | "personal", project: string | null) => render(<AgentPanel lane={lane} project={project} greeting="Good morning, Milo" configured />);

describe("Agent panel", () => {
  it("dictation puts final text in the box (interim greyed) and sends nothing until Send", async () => {
    (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRecognition;
    panel("work", "acme/api");
    const mic = await screen.findByRole("button", { name: "Dictate" });
    expect(mic.hasAttribute("disabled")).toBe(false);
    fireEvent.click(mic);
    const rec = FakeRecognition.last!;
    expect(rec).toMatchObject({ continuous: true, interimResults: true, started: true });
    expect(screen.getByRole("button", { name: "Stop dictation" }).getAttribute("aria-pressed")).toBe("true");
    act(() => rec.onresult!({ resultIndex: 0, results: [result("ship the", false)] }));
    expect(screen.getByText("ship the")).toBeTruthy();
    act(() => rec.onresult!({ resultIndex: 0, results: [result("ship the fix today", true)] }));
    // the next session event carries the old result too; only the new one is appended
    act(() => rec.onresult!({ resultIndex: 1, results: [result("ship the fix today", true), result("please", true)] }));
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe("ship the fix today please");
    expect(posted).toHaveLength(0);
    // Esc stops listening
    fireEvent.keyDown(window, { key: "Escape" });
    expect(rec.started).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({ text: "ship the fix today please", lane: "work", project: "acme/api" });
  });

  it("shows a dictation error inline", async () => {
    (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRecognition;
    panel("personal", null);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    act(() => FakeRecognition.last!.onerror!({ error: "not-allowed" }));
    expect(screen.getByRole("alert").textContent).toContain("Microphone access was refused");
  });

  it("without the Speech API the mic is disabled with the explanation", () => {
    panel("work", "acme/api");
    const mic = screen.getByRole("button", { name: "Dictate" });
    expect(mic.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Voice input isn't supported in this browser")).toBeTruthy();
  });

  it("the personal thread posts with lane personal and no project, optimistically", async () => {
    panel("personal", null);
    await waitFor(() => expect(gets).toEqual(["/api/ops/threads?lane=personal"]));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "What's due?" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    // shown at once, before the server answers
    expect(screen.getByText("What's due?")).toBeTruthy();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].url).toBe("/api/ops/threads");
    expect(posted[0].body).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), text: "What's due?", lane: "personal" });
    expect(await screen.findByText("Queued: sent when the concierge is back")).toBeTruthy();
  });

  it("the engine switch is a radio group; choosing Personal opens the personal page", () => {
    panel("work", "acme/api");
    const work = screen.getByRole("radio", { name: "Work" });
    expect(work.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(work, { key: "ArrowRight" });
    expect(h.push).toHaveBeenCalledWith("/ops/work-mode/personal");
    fireEvent.click(screen.getByRole("radio", { name: "Personal" }));
    expect(h.push).toHaveBeenLastCalledWith("/ops/work-mode/personal");
  });

  it("on the overview, either side of the switch opens its page", () => {
    h.pathname = "/ops/work-mode";
    panel("work", null);
    fireEvent.click(screen.getByRole("radio", { name: "Work" }));
    expect(h.push).toHaveBeenCalledWith("/ops/work-mode/work");
    // already on a work project page: Work stays put
    cleanup();
    h.push.mockReset();
    h.pathname = "/ops/work-mode/work/acme~api";
    panel("work", "acme/api");
    fireEvent.click(screen.getByRole("radio", { name: "Work" }));
    expect(h.push).not.toHaveBeenCalled();
  });

  it("work without a project has no thread to post to", () => {
    panel("work", null);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
    expect(gets).toEqual([]);
  });
});
