import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Work mode and the ops components that render on the Work mode palette (.ops-dark) stay at 12px or more.
// jobs-panel, devices-panel and coding-form are left to the PR #96 follow-up.
const TINY = /text-\[(?:9|10|11)px\]|text-2xs/;
const SKIP = new Set(["jobs-panel.tsx", "devices-panel.tsx", "coding-form.tsx"]);
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const src = ["src/components/work-mode", "src/app/(work-mode)", "src/components/ops"]
  .flatMap((d) => files(join(process.cwd(), d)))
  .filter((f) => /\.tsx$/.test(f) && !SKIP.has(f.split("/").pop()!));

describe("Work mode readability", () => {
  it.each(src)("no text under 12px in %s", (f) => {
    expect(readFileSync(f, "utf8")).not.toMatch(TINY);
  });

  it("inputs stay 16px on phones", () => {
    expect(readFileSync(join(process.cwd(), "src/components/work-mode/bits.tsx"), "utf8")).toMatch(/export const INPUT = [^\n]*\btext-base\b/);
  });
});
