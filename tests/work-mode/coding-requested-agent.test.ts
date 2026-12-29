import { describe, expect, it } from "vitest";
import type { Job, JobInput } from "@ops-hub/client";
import { validateCoding } from "@/lib/ops/coding";

const valid = { lane: "hub", repo: "acme/api", title: "T", description: "D", idempotency_key: "k1" };

describe("client 0.28.0 types", () => {
  it("JobInput and Job carry requested_agent", () => {
    const input: JobInput = { lane: "hub", path: ".", title: "T", prompt: "P", idempotency_key: "k", requested_agent: "ui-tokens" };
    const field: Job["requested_agent"] = "ui-tokens";
    expect(input.requested_agent).toBe(field);
  });
});

describe("validateCoding requested_agent", () => {
  it("a stage agent is kept and forces plan drive", () => {
    const r = validateCoding({ ...valid, requested_agent: "ui-tokens" });
    expect(r.ok && r.value.requested_agent).toBe("ui-tokens");
    expect(r.ok && r.value.drive).toBe("plan");
  });
  it("auto drive is overridden by a requested agent", () => {
    const r = validateCoding({ ...valid, requested_agent: "ui-qa", drive: "auto" });
    expect(r.ok && r.value.drive).toBe("plan");
  });
  it("an agent that is not started as a job is a 400 error", () => {
    expect(validateCoding({ ...valid, requested_agent: "qualifier" })).toEqual({ ok: false, error: "requested_agent must be an agent the Run button starts as a job" });
    expect(validateCoding({ ...valid, requested_agent: "ui-builder" }).ok).toBe(false);
    expect(validateCoding({ ...valid, requested_agent: "builder" }).ok).toBe(false);
  });
  it("Run: a job agent keeps the body's drive and goes to the hub as a v3 job in the lane", () => {
    const r = validateCoding({ lane: "hub", requested_agent: "agent-researcher", drive: "auto", title: "T", description: "D", idempotency_key: "k2" });
    expect(r.ok && r.value).toMatchObject({ lane: "hub", requested_agent: "agent-researcher", drive: "auto", flow: "v3" });
    const maker = validateCoding({ ...valid, repo: "milosanokklis-debug/ops-controller", requested_agent: "agent-maker", drive: "plan" });
    expect(maker.ok && maker.value).toMatchObject({ requested_agent: "agent-maker", drive: "plan", repo: "milosanokklis-debug/ops-controller" });
    expect(validateCoding({ ...valid, requested_agent: "ops-builder" }).ok).toBe(true);
  });
  it("a body without it has no requested_agent key", () => {
    const r = validateCoding(valid);
    expect(r.ok && "requested_agent" in r.value).toBe(false);
    expect(r.ok && "drive" in r.value).toBe(false);
  });
});

describe("validateCoding priority", () => {
  it("passes 0 to 3 on, and leaves a body without one to the hub's default", () => {
    for (const priority of [0, 1, 2, 3]) expect(validateCoding({ ...valid, priority })).toMatchObject({ ok: true, value: { priority } });
    const r = validateCoding(valid);
    expect(r.ok && "priority" in r.value).toBe(false);
  });
  it("refuses 4, -1 and text", () => {
    for (const priority of [4, -1, "high", "1", 1.5, null]) expect(validateCoding({ ...valid, priority }), String(priority)).toEqual({ ok: false, error: "priority must be 0, 1, 2 or 3" });
  });
});
