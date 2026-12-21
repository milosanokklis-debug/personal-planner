import { describe, expect, it } from "vitest";
import type { Project, ProjectSection } from "@ops-hub/client";
import { needsYou, nextSection, sectionParts } from "@/lib/ops/projects-shape";

const section = (key: string, state: ProjectSection["state"], position = 0, job: ProjectSection["job"] = null): ProjectSection => ({
  key, position, title: key, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
  created_at: "", updated_at: "", state, job,
});
const job = (id: string, state: Project["jobs"][number]["state"]) => ({ id, title: id, state, project_role: "change" }) as Project["jobs"][number];

describe("scan helpers", () => {
  it("nextSection: the first ready section without a job, by position", () => {
    const next = nextSection([section("later", "ready", 2), section("first", "done", 1)]);
    expect(next?.key).toBe("later");
    expect(nextSection([section("a", "done", 0), section("b", "ready", 1, { id: "j", state: "building", title: "b" } as ProjectSection["job"])])).toBeNull();
  });

  it("needsYou: failed sections and jobs waiting for approval", () => {
    const items = needsYou({ sections: [section("api", "failed"), section("ui", "ready")], jobs: [job("j1", "awaiting_approval"), job("j2", "building")] });
    expect(items.map((i) => (i.kind === "section" ? i.section.key : i.job.id))).toEqual(["api", "j1"]);
  });

  it("sectionParts: done, running, failed and to-do as StackedBar parts", () => {
    const sections = [
      section("d1", "done"), section("d2", "done"), section("a", "active"), section("f", "failed"),
      section("r1", "ready"), section("r2", "ready"), section("r3", "ready"),
    ];
    expect(sectionParts(sections).map((p) => [p.count, p.tone])).toEqual([[2, "green"], [1, "blue"], [1, "red"], [3, "plain"]]);
    expect(sectionParts({ total: 7, done: 2, active: 1, failed: 1, ready: 3, blocked: 0, skipped: 0 }).map((p) => p.count)).toEqual([2, 1, 1, 3]);
  });
});
