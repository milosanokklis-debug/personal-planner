import { describe, expect, it } from "vitest";
import { toSpoken } from "@/lib/ops/spoken";

const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter(Boolean).length;

describe("toSpoken", () => {
  it("drops tables, markdown, code, links and ids and keeps at most 3 sentences", () => {
    const reply = [
      "## Done",
      "| job | state |",
      "|---|---|",
      "| 78406412 | building |",
      "",
      "I **retried** job 78406412-8a94-414c-ba51-eb34d797d841 and it is `building` now.",
      "See https://github.com/o/r/pull/12 for the PR.",
      "```",
      "opsctl console retry abc1234",
      "```",
      "Commit 3f9a2b1c landed. The Qualifier asked one question. Answer it when you can. Then it builds.",
    ].join("\n");
    const s = toSpoken(reply);
    expect(sentences(s)).toBeLessThanOrEqual(3);
    for (const c of ["|", "#", "*", "`", "http"]) expect(s).not.toContain(c);
    expect(s).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
    expect(s).not.toMatch(/\b[0-9a-f]{7,}\b/i);
    expect(s).toMatch(/^I retried job/);
  });

  it("keeps a short plain reply as it is, caps a long one near 300 characters", () => {
    expect(toSpoken("Done. Nothing else needs you.")).toBe("Done. Nothing else needs you.");
    expect(toSpoken(`${"word ".repeat(120)}end.`).length).toBeLessThanOrEqual(301);
    expect(toSpoken("")).toBe("");
  });

  it("drops links written without a scheme", () => {
    expect(toSpoken("The PR is github.com/o/r/pull/12 now.")).toBe("The PR is now.");
  });

  it("keeps link text and list items", () => {
    expect(toSpoken("- Opened [the PR](https://x.test/1).\n- CI is green.")).toBe("Opened the PR. CI is green.");
  });
});
