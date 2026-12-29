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
  it("a stage agent stays plan whatever the body says", () => {
    const r = validateCoding({ ...valid, requested_agent: "ui-qa", drive: "auto" });
    expect(r.ok && r.value.drive).toBe("plan");
  });
  it("an agent that is not started as a job is a 400 error", () => {
    expect(validateCoding({ ...valid, requested_agent: "qualifier" })).toEqual({ ok: false, error: "requested_agent must be an agent the Run button starts as a job" });
    expect(validateCoding({ ...valid, requested_agent: "ui-builder" }).ok).toBe(false);
    expect(validateCoding({ ...valid, requested_agent: "builder" }).ok).toBe(false);
  });
  it("Run: a job agent goes to the hub as a v3 job in the lane, without a drive", () => {
    const r = validateCoding({ lane: "hub", requested_agent: "agent-researcher", drive: "auto", title: "T", description: "D", idempotency_key: "k2" });
    expect(r.ok && r.value).toMatchObject({ lane: "hub", requested_agent: "agent-researcher", flow: "v3" });
    expect(r.ok && "drive" in r.value).toBe(false);
    const maker = validateCoding({ ...valid, repo: "milosanokklis-debug/ops-controller", requested_agent: "agent-maker" });
    expect(maker.ok && maker.value).toMatchObject({ requested_agent: "agent-maker", repo: "milosanokklis-debug/ops-controller" });
    expect(validateCoding({ ...valid, requested_agent: "ops-builder" }).ok).toBe(true);
  });
  it("plan for any other job is refused, never turned into a job that merges by itself", () => {
    for (const b of [{ ...valid, drive: "plan" }, { ...valid, requested_agent: "agent-maker", drive: "plan" }])
      expect(validateCoding(b)).toEqual({ ok: false, error: "only a talk with a stage agent is planned in the chat; every other job runs by itself" });
  });
  it("a body without it has no requested_agent key", () => {
    const r = validateCoding(valid);
    expect(r.ok && "requested_agent" in r.value).toBe(false);
    expect(r.ok && "drive" in r.value).toBe(false);
  });
});
