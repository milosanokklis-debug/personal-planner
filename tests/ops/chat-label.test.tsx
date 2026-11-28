// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/ops/chat-shape";

const QUEUED = "Queued: sent when the concierge is back";
const msg = (id: string, state: ChatMessage["state"], last_error: string | null): ChatMessage => ({
  id, text: `text ${id}`, state, reply: null, created_at: "2026-11-28T05:00:00.000Z", sent_at: null, last_error,
});

beforeEach(() => vi.stubGlobal("fetch", () => new Promise(() => {})));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function statusOf(m: ChatMessage): Promise<string> {
  const { ChatPanel } = await import("@/components/ops/chat-panel");
  const { container } = render(<ChatPanel configured initial={[m]} />);
  const li = [...container.querySelectorAll('ol[aria-label="Messages"] li')].find((el) => el.textContent?.includes(m.text));
  expect(li, "the message is rendered").toBeTruthy();
  return li!.textContent!.replace(m.text, "").trim();
}

describe("chat message status (AC-6.4)", () => {
  it("AC-6.4 a queued message whose last try got a concierge error shows that error, not Queued", async () => {
    for (const e of ["model_failed", "http_401", "http_403", "bad_reply"]) {
      const s = await statusOf(msg(`q-${e}`, "queued", e));
      expect(s, e).toContain(e);
      expect(s, e).not.toBe(QUEUED);
      cleanup();
    }
  });

  it("AC-6.4 a queued message that is only waiting for an unreachable concierge still shows Queued", async () => {
    for (const e of [null, "http_502", "http_503", "http_530", "http_429", "TypeError", "TimeoutError", "not_configured"]) {
      expect(await statusOf(msg(`u-${e}`, "queued", e)), String(e)).toBe(QUEUED);
      cleanup();
    }
  });

  it("AC-6.4 a failed message shows Not delivered with its reason", async () => {
    const s = await statusOf(msg("f-1", "failed", "model_failed"));
    expect(s).toContain("Not delivered");
    expect(s).toContain("model_failed");
  });
});
