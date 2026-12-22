import { describe, expect, it, vi } from "vitest";
import { routeUtterance } from "@/components/voice/route-utterance";
import type { VoiceLane } from "@/components/voice/lane-router";

describe("routeUtterance", () => {
  it("keeps the lane sticky and posts in order", async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, value: {} });
    let lane: VoiceLane = "personal";
    const actions: string[] = [];
    for (const u of ["switch to work", "do X", "hub, y", "z"]) {
      const r = await routeUtterance(lane, u, post);
      lane = r.lane;
      actions.push(r.action);
    }
    expect(actions).toEqual(["switched", "sent", "sent", "sent"]);
    expect(post.mock.calls).toEqual([
      ["/api/ops/console/work/messages", { text: "do X" }],
      ["/api/ops/console/hub/messages", { text: "y" }],
      ["/api/ops/console/hub/messages", { text: "z" }],
    ]);
    expect(lane).toBe("hub");
  });

  it.each(["back to concierge", "on work back to the concierge", "hub: concierge, take over"])("'%s' leaves for the Concierge: no post, same lane", async (u) => {
    const post = vi.fn();
    expect(await routeUtterance("personal", u, post)).toEqual({ lane: "personal", action: "detach" });
    expect(post).not.toHaveBeenCalled();
  });

  it("posts nothing for switch-only, which-lane or empty", async () => {
    const post = vi.fn();
    expect((await routeUtterance("personal", "on hub", post)).action).toBe("switched");
    expect((await routeUtterance("hub", "which lane", post)).action).toBe("local");
    expect((await routeUtterance("hub", " ", post)).action).toBe("empty");
    expect(post).not.toHaveBeenCalled();
  });
});
