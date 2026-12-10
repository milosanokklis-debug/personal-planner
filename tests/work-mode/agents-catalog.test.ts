import { describe, expect, it } from "vitest";
import { AGENTS } from "@/lib/ops/agents";

const IDS = ["qualifier", "builder", "ui-builder", "ui-forge", "local-builder", "bigbosssteven", "lane-console", "project-planner", "project-qualifier", "project-scribe", "agent-audit", "agent-improver", "hub-audit", "hub-improver", "qa-kevin", "devops", "canvas", "email", "scholarships", "speech", "concierge"];

describe("agent catalog", () => {
  it("lists every known agent once", () => {
    const ids = AGENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of IDS) expect(ids).toContain(id);
  });

  it.each(AGENTS.map((a) => [a.id, a] as const))("%s is complete", (_, a) => {
    expect(a.does.trim()).not.toBe("");
    expect(a.startedBy.trim()).not.toBe("");
    expect(a.how.length).toBeGreaterThanOrEqual(3);
    expect(a.how.length).toBeLessThanOrEqual(5);
    expect(["coding", "life", "chat"]).toContain(a.group);
  });

  it("only the concierge can be chatted with, at /ops/chat", () => {
    const chatty = AGENTS.filter((a) => a.chat.kind === "link");
    expect(chatty.map((a) => a.id)).toEqual(["concierge"]);
    expect(chatty[0].chat).toEqual({ kind: "link", href: "/ops/chat" });
  });
});
