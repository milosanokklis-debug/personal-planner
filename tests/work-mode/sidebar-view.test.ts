import { describe, expect, it } from "vitest";
import { resolveSidebarView } from "@/lib/ops/console-view";

describe("resolveSidebarView", () => {
  it("only jobs gives jobs; anything else is repos", () => {
    expect([resolveSidebarView("jobs"), resolveSidebarView("repos"), resolveSidebarView(undefined), resolveSidebarView("junk")]).toEqual(["jobs", "repos", "repos", "repos"]);
  });
});
