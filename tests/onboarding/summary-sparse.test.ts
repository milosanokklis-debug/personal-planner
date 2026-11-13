import { describe, expect, it } from "vitest";
import { buildSummary } from "@/app/onboarding/summary";

describe("summary of sparse list rows", () => {
  it("AC-I5 name-only hobby review text has no 'undefined'", () => {
    const text = JSON.stringify(buildSummary({ hobbies: [{ name: "Chess" }] }));
    expect(text).not.toMatch(/undefined/);
    expect(text).toContain("Chess");
  });

  it("AC-I5 shows only the fields present", () => {
    const [line] = buildSummary({ hobbies: [{ name: "Run", perWeek: 3 }] });
    expect(line.value).toBe("Run (3x per week)");
  });
});
