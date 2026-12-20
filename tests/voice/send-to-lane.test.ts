import { describe, expect, it, vi } from "vitest";
import { sendToLane } from "@/components/voice/send-to-lane";
import type { VoiceLane } from "@/components/voice/lane-router";

describe("sendToLane", () => {
  it("posts the text to the lane's terminal 1", async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, value: {} });
    const r = await sendToLane("work", "x", post);
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith("/api/ops/console/work/messages", { text: "x" });
    expect(r).toEqual({ ok: true, value: {} });
  });

  it("posts nothing for empty text or an unknown lane", async () => {
    const post = vi.fn();
    await sendToLane("work", "  ", post);
    await sendToLane("evil/../x" as VoiceLane, "x", post);
    expect(post).not.toHaveBeenCalled();
  });

  it("returns a failed result unchanged", async () => {
    const failed = { ok: false as const, error: "Failed (500)." };
    expect(await sendToLane("hub", "x", vi.fn().mockResolvedValue(failed))).toBe(failed);
  });
});
