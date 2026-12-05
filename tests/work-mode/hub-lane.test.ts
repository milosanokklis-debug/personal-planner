import type { HubRepos, Lane } from "@ops-hub/client";
import { describe, expect, expectTypeOf, it } from "vitest";

describe("hub lane", () => {
  it("the vendored client knows the hub lane and HubRepos", () => {
    const l: Lane = "hub";
    expect(l).toBe("hub");
    expectTypeOf<HubRepos>().toHaveProperty("repos");
  });
});
