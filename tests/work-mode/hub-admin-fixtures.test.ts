import type { AuditorsResponse, FindingsResponse, SweepReport } from "@ops-hub/client";
import { describe, expect, it } from "vitest";
import { NOW, auditorsFixture, findingsFixture, sweepsFixture } from "../fixtures/hub-admin";

// The types are checked by `npm run typecheck`; these assert the cases the panel tests rely on.
const auditors: AuditorsResponse = auditorsFixture(NOW);
const findings: FindingsResponse = findingsFixture(NOW);
const sweeps: { sweeps: SweepReport[] } = sweepsFixture(NOW);

describe("auditor fixtures", () => {
  it("has the five auditors, one with a failed self-test and a running target", () => {
    expect(auditors.auditors.map((a) => a.key)).toEqual(["agent-audit", "agent-improver", "hub-audit", "hub-improver", "lane-sweep"]);
    expect(auditors.kill_switch).toBe(false);
    const failed = auditors.auditors.find((a) => a.selftest.state === "failed");
    expect(failed?.current_target).toBeTruthy();
    expect(failed?.running_job_id).toBeTruthy();
  });

  it("covers every after_fix value, null and insufficient_runs, a fix job with a PR and a finding without one", () => {
    const f = findings.findings;
    for (const v of ["improved", "no_change", "worse", null]) expect(f.some((x) => x.after_fix === v)).toBe(true);
    expect(f.some((x) => x.after_fix_note === "insufficient_runs")).toBe(true);
    expect(f.some((x) => x.fix_job?.pr_url)).toBe(true);
    expect(f.some((x) => x.fix_job === null)).toBe(true);
    expect(findings.target_notes.length).toBeGreaterThan(0);
  });

  it("has five sweeps", () => {
    expect(sweeps.sweeps).toHaveLength(5);
  });
});
