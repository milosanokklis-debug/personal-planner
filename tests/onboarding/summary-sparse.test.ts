import { describe, expect, it } from "vitest";
import { buildSummary } from "@/app/onboarding/summary";

describe("summary of sparse list rows", () => {
  it("AC-I5 name-only goal review text has no 'undefined'", () => {
    const text = JSON.stringify(buildSummary({ goals: [{ name: "Chess" }] }));
    expect(text).not.toMatch(/undefined/);
    expect(text).toContain("Chess");
  });

  it("AC-I5 shows only the fields present", () => {
    const [line] = buildSummary({ goals: [{ title: "Run", deadline: "2027-01-01" }] });
    expect(line.value).toBe("Run (by 2027-01-01)");
  });
});
