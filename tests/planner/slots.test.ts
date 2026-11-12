import { describe, expect, it } from "vitest";
import { parseBoundaries } from "@/lib/planner/boundaries";

const TZ = "America/New_York";

describe("boundaries", () => {
  it("AC-2.1 defaults for bad input", () => {
    expect(parseBoundaries(null)).toEqual({
      tz: TZ, sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: 10,
    });
    expect(parseBoundaries({ planner: { boundaries: { bufferMin: "x" } } }).bufferMin).toBe(10);
  });
});
