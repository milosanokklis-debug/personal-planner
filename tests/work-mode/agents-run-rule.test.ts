import { describe, expect, it } from "vitest";
import type { Agent as HubAgent } from "@ops-hub/client";
import { AGENTS, hubAgentFor, runRule } from "@/lib/ops/agents";

// Typecheck keeps this equal to the hub client's agent list (hub v3.67).
const HUB_AGENTS: Record<HubAgent, true> = {
  "ops-builder": true, "ui-builder": true, "local-builder": true, "ui-forge": true, "agent-researcher": true, "agent-maker": true,
  "ui-tokens": true, "ui-components": true, "ui-layout": true, "ui-state": true, "ui-qa": true,
};
const JOB = ["agent-researcher", "agent-maker", "local-builder", "builder", "ui-tokens", "ui-components", "ui-layout", "ui-state", "ui-qa"];
const AUDITORS = ["agent-audit", "hub-audit", "agent-improver", "hub-improver"];
const NONE = ["qualifier", "bigbosssteven", "devops", "qa-kevin", "project-scribe", "project-manager", "ui-forge-critic", "agent-research-reader"];

describe("runnable rule", () => {
  it("job agents start a hub job with their hub agent; builder is ops-builder", () => {
    for (const id of JOB) expect(runRule(id)?.kind, id).toBe("job");
    expect(hubAgentFor("builder")).toBe("ops-builder");
    expect(hubAgentFor("agent-researcher")).toBe("agent-researcher");
    expect(hubAgentFor("qualifier")).toBeNull();
    expect(runRule("agent-maker")).toMatchObject({ kind: "job", agent: "agent-maker", repo: "required", defaultRepo: "milosanokklis-debug/ops-controller" });
  });

  it("every job agent is in the hub client's agent list", () => {
    for (const a of AGENTS) if (a.run.kind === "job") expect(Object.keys(HUB_AGENTS), a.id).toContain(a.run.agent);
  });

  it("the four auditors and improvers use the auditor test run", () => {
    for (const id of AUDITORS) expect(runRule(id), id).toEqual({ kind: "auditor", key: id });
  });

  it("the PC timer agents run from the timer agents page", () => {
    for (const id of ["canvas", "email", "scholarships"]) expect(runRule(id), id).toEqual({ kind: "timer" });
  });

  it("event-started agents and helpers say why they can't be started by hand", () => {
    for (const id of NONE) {
      const r = runRule(id);
      expect(r?.kind, id).toBe("none");
      expect(r?.kind === "none" && r.why.trim(), id).toBeTruthy();
    }
    expect(runRule("ui-forge-critic")).toEqual({ kind: "none", why: "A helper started by ui-forge" });
    expect(runRule("nope")).toBeNull();
  });

  it("helpers are their own group; each agent names its definition file, personal agents none", () => {
    expect(AGENTS.find((a) => a.id === "ui-forge-critic")?.group).toBe("helpers");
    expect(AGENTS.find((a) => a.id === "agent-maker")?.definition).toBe("agents/agent-maker.md");
    for (const id of ["canvas", "email", "scholarships"]) expect(AGENTS.find((a) => a.id === id)?.definition, id).toBeNull();
  });
});
