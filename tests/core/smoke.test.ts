import { expect, it } from "vitest";
import nextConfig from "../../next.config";

it("builds a standalone output", () => {
  expect(nextConfig.output).toBe("standalone");
});
