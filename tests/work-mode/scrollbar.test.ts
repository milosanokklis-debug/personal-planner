import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const layout = readFileSync(join(process.cwd(), "src/app/(work-mode)/ops/work-mode/layout.tsx"), "utf8");

it("Work Mode scrollbars are thin and use only --wm-* colours", () => {
  const start = css.indexOf(".wm-scroll,");
  expect(start).toBeGreaterThan(-1);
  const rules = css.slice(start);
  expect(rules).toContain("scrollbar-width: thin;");
  expect(rules).toMatch(/scrollbar-color:\s*var\(--wm-[\w-]+\) transparent;/);
  expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
  for (const m of rules.matchAll(/background:\s*([^;]+);/g)) expect(m[1]).toMatch(/^(transparent|var\(--wm-)/);
});

it("the Work Mode layout carries the scoping class", () => {
  expect(layout).toContain("wm-scroll");
});
