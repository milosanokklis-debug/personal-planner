import { describe, expect, it } from "vitest";
import { AGENTS, talkHref } from "@/lib/ops/agents";

const IDS = ["qualifier", "builder", "local-builder", "bigbosssteven", "lane-console", "concierge-console", "project-console", "project-planner", "project-qualifier", "project-scribe", "agent-audit", "agent-improver", "hub-audit", "qa-kevin", "devops", "agent-researcher", "agent-maker", "ui-tokens", "ui-components", "ui-layout", "ui-state", "ui-qa", "canvas", "email", "scholarships", "speech", "concierge"];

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
    expect(["coding", "life", "chat", "helpers"]).toContain(a.group);
  });

  it("only the concierge can be chatted with, at /ops/chat", () => {
    const chatty = AGENTS.filter((a) => a.chat.kind === "link");
    expect(chatty.map((a) => a.id)).toEqual(["concierge"]);
    expect(chatty[0].chat).toEqual({ kind: "link", href: "/ops/chat" });
  });

  it("has no retired UI agent and nothing deprecated", () => {
    expect(AGENTS.filter((a) => a.deprecated || a.id === "ui-builder" || a.id.startsWith("ui-forge")).map((a) => a.id)).toEqual([]);
  });

  it("only the five ui stage agents can be talked to", () => {
    expect(AGENTS.filter((a) => a.talk).map((a) => a.id)).toEqual(["ui-tokens", "ui-components", "ui-layout", "ui-state", "ui-qa"]);
  });

  it("talkHref opens the new-job form with the agent", () => {
    expect(talkHref("ui-tokens", "hub")).toBe("/ops/work-mode/new?lane=hub&agent=ui-tokens");
  });
});

describe("project-console card (hub v3.76)", () => {
  it("is a coding agent started by a project console message, with its definition", () => {
    const a = AGENTS.find((x) => x.id === "project-console");
    expect(a).toMatchObject({ group: "coding", startedBy: "Your message in a project's console", definition: "agents/project-console.md" });
  });
});

describe("taskmaster card (hub v3.97)", () => {
  it("is a coding agent the listener starts for a finished job, with its definition", () => {
    const a = AGENTS.find((x) => x.id === "taskmaster");
    expect(a).toMatchObject({ group: "coding", definition: "agents/taskmaster.md", run: { kind: "none" } });
    expect(a?.startedBy).toMatch(/finished/i);
  });
});
