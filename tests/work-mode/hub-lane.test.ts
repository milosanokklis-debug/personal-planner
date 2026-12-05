import type { HubRepos, Lane } from "@ops-hub/client";
import { describe, expect, expectTypeOf, it } from "vitest";
import { validateCoding } from "@/lib/ops/coding";
import { resolveLane } from "@/lib/ops/console-view";
import { jobsTabLane, parseLane } from "@/lib/ops/lane";

describe("hub lane", () => {
  it("the vendored client knows the hub lane and HubRepos", () => {
    const l: Lane = "hub";
    expect(l).toBe("hub");
    expectTypeOf<HubRepos>().toHaveProperty("repos");
  });

  it("parses and resolves the hub lane", () => {
    expect(parseLane("hub")).toBe("hub");
    expect(resolveLane("hub", null)).toBe("hub");
    expect(resolveLane(undefined, "hub")).toBe("hub");
  });

  it("/ops/jobs keeps two tabs: hub reads as the Personal tab", () => {
    expect(jobsTabLane("hub")).toBe("personal");
    expect(jobsTabLane("work")).toBe("work");
  });

  it("the coding validator accepts a hub-lane job", () => {
    const r = validateCoding({ lane: "hub", repo: "a/b", title: "t", description: "d", idempotency_key: "k" });
    expect(r.ok && r.value.lane).toBe("hub");
  });
});
