import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findViolations } from "../../scripts/check-isolation.mjs";

const run = (files: string, env: Record<string, string> = {}) =>
  spawnSync("node", ["scripts/check-isolation.mjs", "--files", files], { env: { ...process.env, ISOLATION_PHASE: "", PHASE: "", ...env }, encoding: "utf8" });

describe("findViolations", () => {
  it("flags work-side, email and canvas files", () => {
    expect(findViolations(["src/lib/todos/email.ts"])).toEqual(["src/lib/todos/email.ts"]);
    expect(findViolations(["src/components/work-mode/x.tsx"])).toEqual(["src/components/work-mode/x.tsx"]);
    expect(findViolations(["src/lib/triage/x.ts", "tests/work-mode/a.test.ts"])).toHaveLength(2);
  });
  it("passes life and home files", () => {
    expect(findViolations(["src/app/(life)/life/page.tsx", "src/app/page.tsx"])).toEqual([]);
  });
  it("phase 2 keeps only email and canvas library paths protected", () => {
    expect(findViolations(["src/components/work-mode/x.tsx"], "2")).toEqual([]);
    expect(findViolations(["src/lib/integrations/canvas.ts"], "2")).toHaveLength(1);
  });
});

describe("check-isolation CLI", () => {
  it("exits 1 on a protected file and 0 otherwise", () => {
    const bad = run("src/lib/integrations/canvas.ts");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("src/lib/integrations/canvas.ts");
    expect(run("src/app/page.tsx").status).toBe(0);
  });
  it("ISOLATION_PHASE=2 skips work-side protection", () => {
    expect(run("src/lib/triage/x.ts", { ISOLATION_PHASE: "2" }).status).toBe(0);
  });
});

describe("greenlight workflow", () => {
  it("lint job runs the guard with full history", () => {
    const wf = readFileSync(".github/workflows/greenlight.yml", "utf8");
    const lint = wf.slice(wf.indexOf("\n  lint:"), wf.indexOf("\n  typecheck:"));
    expect(lint).toContain("check-isolation.mjs");
    expect(lint).toContain("fetch-depth: 0");
  });
  it("Isolation guard step runs in phase 2", () => {
    const wf = readFileSync(".github/workflows/greenlight.yml", "utf8");
    const step = wf.slice(wf.indexOf("- name: Isolation guard"), wf.indexOf("- name: Lint"));
    expect(step).toContain('ISOLATION_PHASE: "2"');
  });
});
