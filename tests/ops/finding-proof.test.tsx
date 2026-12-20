// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FindingsResponse } from "@ops-hub/client";
import { FindingsList } from "@/components/work-mode/hub-admin-auditors";
import { NOW, findingsFixture } from "../fixtures/hub-admin";

afterEach(cleanup);

/** Proof-first (hub v3.80): a finding shows its proof; one stored before proofs were required shows unproven. */
function withProofs(): FindingsResponse {
  const r = findingsFixture(NOW);
  r.findings = r.findings.map((f) =>
    f.id === "fd-1"
      ? { ...f, proof: [{ kind: "cmd", command: "opsctl stats --by agent", exit: 0, excerpt: "turns/step 9.1 -> 18.4" }, { kind: "ref", ref: "agents/builder.md:40-52", excerpt: "re-reads every file" }] }
      : f.id === "fd-2"
        ? { ...f, proof: [{ kind: "metric", name: "cost_usd", before: 2.1, after: 1.4 }, { kind: "link", url: "https://github.com/acme/api/actions/runs/9" }] }
        : { ...f, proof: null },
  );
  return r;
}
const finding = (summary: string) => screen.getByRole("listitem", { name: summary });

describe("finding proofs", () => {
  it("a cmd proof shows the command, its exit code and the excerpt; a ref its path:line", () => {
    render(<FindingsList initial={{ value: withProofs() }} />);
    const f = finding("Builder turns per step doubled");
    expect(within(f).getByText("opsctl stats --by agent")).toBeTruthy();
    expect(within(f).getByText("exit 0")).toBeTruthy();
    expect(within(f).getByText("turns/step 9.1 -> 18.4")).toBeTruthy();
    expect(within(f).getByText("agents/builder.md:40-52")).toBeTruthy();
    expect(within(f).queryByText(/unproven/i)).toBeNull();
  });

  it("a metric shows before and after, a link opens in a new tab", () => {
    render(<FindingsList initial={{ value: withProofs() }} />);
    const f = finding("Builder cost per job above baseline");
    expect(f.textContent).toContain("cost_usd 2.1 → 1.4");
    const a = within(f).getByRole("link", { name: "https://github.com/acme/api/actions/runs/9" });
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noreferrer");
  });

  it("a finding with proof null (stored before v3.80) shows an unproven badge", () => {
    render(<FindingsList initial={{ value: withProofs() }} />);
    expect(within(finding("Reviewer reads the whole repo")).getByText("Unproven")).toBeTruthy();
  });

  it("a finding from an older hub without the field shows unproven too", () => {
    render(<FindingsList initial={{ value: findingsFixture(NOW) }} />);
    expect(within(finding("Builder turns per step doubled")).getByText("Unproven")).toBeTruthy();
  });

  it("a javascript: link is not rendered as a link", () => {
    const r = withProofs();
    r.findings[0] = { ...r.findings[0], proof: [{ kind: "link", url: "javascript:alert(1)" }] };
    render(<FindingsList initial={{ value: r }} />);
    expect(within(finding(r.findings[0].summary)).queryByRole("link", { name: /javascript/ })).toBeNull();
  });
});
