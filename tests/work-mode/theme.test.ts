import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The Work Mode redesign (docs/work-mode-design/DESIGN.md): new --wm-* tokens, the lane and motion rules, and fonts
// scoped to the Work Mode layout only.
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const css = read("src/app/globals.css");
const root = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
const token = (name: string) => new RegExp(`--${name}:\\s*[^;]+;`).exec(root)?.[0];
const wmLayout = read("src/app/(work-mode)/ops/work-mode/layout.tsx");
const rootLayout = read("src/app/layout.tsx");

const hexLum = (v: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const value = (name: string) => /:\s*(#[0-9a-f]{6})/i.exec(token(name) ?? "")?.[1] ?? "";

describe("Work Mode theme", () => {
  it.each([
    "wm-blue-rail", "wm-green-rail", "wm-blue-tick", "wm-green-tick", "wm-blue-grid", "wm-green-grid",
    "wm-blue-bracket", "wm-green-bracket", "wm-blue-glow", "wm-green-glow", "wm-focus-glow", "wm-scrim",
  ])("the first :root block defines --%s", (name) => {
    expect(token(name)).toBeTruthy();
  });

  // The surfaces before the redesign; each must get darker.
  it.each([["wm-backdrop", "#050506"], ["wm-frame", "#0b0b0d"], ["wm-panel", "#111113"], ["wm-card", "#151518"]])("--%s is darker than before", (name, old) => {
    expect(value(name)).toMatch(/^#/);
    expect(hexLum(value(name))).toBeLessThan(hexLum(old));
  });

  it("maps each lane to the --wm-lane aliases on the frame", () => {
    expect(css).toMatch(/\[data-wm-lane="work"\][^{]*\{[^}]*--wm-lane:\s*var\(--wm-blue\)/);
    expect(css).toMatch(/\[data-wm-lane="personal"\][^{]*\{[^}]*--wm-lane:\s*var\(--wm-green\)/);
  });

  it("maps the hub lane to amber, with its own rail, tick, grid, bracket and glow", () => {
    const hub = /\[data-wm-frame\]\[data-wm-lane="hub"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(hub).toMatch(/--wm-lane:\s*var\(--wm-amber\);/);
    expect(hub).toMatch(/--wm-lane-dim:\s*var\(--wm-amber-dim\);/);
    for (const t of ["rail", "tick", "grid", "bracket", "glow"]) {
      expect(hub).toContain(`--wm-${t}: var(--wm-amber-${t});`);
      expect(token(`wm-amber-${t}`)).toMatch(/rgb\(243 181 63 \/ 0\.\d+\)/);
    }
  });

  it("switches every animation and transition off under data-wm-motion=off", () => {
    const rule = /\[data-wm-motion="off"\][^{]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/animation:\s*none\s*!important/);
    expect(rule).toMatch(/transition-duration:\s*0s?\s*!important/);
  });

  it("loads the Work Mode fonts with next/font in the Work Mode layout and applies their variables", () => {
    expect(wmLayout).toMatch(/from "next\/font\/google"/);
    expect(wmLayout).toMatch(/variable:\s*"--wm-font-sans"/);
    expect(wmLayout).toMatch(/variable:\s*"--wm-font-mono"/);
    expect((wmLayout.match(/\.variable\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("the root layout does not load the Work Mode fonts", () => {
    expect(rootLayout).not.toMatch(/next\/font/);
    expect(rootLayout).not.toMatch(/--wm-font/);
  });
});
