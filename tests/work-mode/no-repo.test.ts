import { describe, expect, it } from "vitest";
import { validateCoding } from "@/lib/ops/coding";
import { validateProject } from "@/lib/ops/projects";

describe("v3.58 jobs and projects without a repo", () => {
  it("validateCoding without a repo is ok and has no repo key", () => {
    for (const repo of [undefined, "", "  "]) {
      const r = validateCoding({ lane: "hub", repo, title: "t", description: "d", idempotency_key: "k" });
      expect(r.ok, String(repo)).toBe(true);
      expect(r.ok && r.value).not.toHaveProperty("repo");
    }
    const withRepo = validateCoding({ lane: "work", repo: "a/b", title: "t", description: "d", idempotency_key: "k" });
    expect(withRepo.ok && withRepo.value.repo).toBe("a/b");
  });

  it("validateProject without repos is ok with repos []", () => {
    for (const repos of [undefined, []]) {
      const r = validateProject({ lane: "work", title: "t", proposal: "p", repos, idempotency_key: "k" });
      expect(r).toEqual({ ok: true, value: { lane: "work", title: "t", proposal: "p", repos: [], idempotency_key: "k" } });
    }
    expect(validateProject({ lane: "work", title: "t", proposal: "p", repos: ["bad"], idempotency_key: "k" }).ok).toBe(false);
  });
});
