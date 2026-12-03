import { describe, expect, it } from "vitest";
import { resolveSidebarView } from "@/lib/ops/console-view";

describe("resolveSidebarView", () => {
  it("only jobs gives jobs; anything else, a saved repos choice too, is projects", () => {
    expect([resolveSidebarView("jobs"), resolveSidebarView("repos"), resolveSidebarView("projects"), resolveSidebarView(undefined), resolveSidebarView("junk")])
      .toEqual(["jobs", "projects", "projects", "projects", "projects"]);
  });
});
