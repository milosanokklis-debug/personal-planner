import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function vars(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() !== selector) continue;
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const dark = vars(".lf-root");
const themes: Record<string, Record<string, string>> = {
  dark,
  light: { ...dark, ...vars('.lf-root[data-lf-theme="light"]') },
};
const names = ["canvas", "surface", "surface-2", "border", "text", "text-muted", "text-subtle", "accent", "accent-fg", "success", "danger", "focus"];

for (const [theme, v] of Object.entries(themes)) {
  it(`${theme}: every --lf-* colour exists as a hex`, () => {
    for (const n of names) expect(v[`--lf-${n}`], n).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it(`${theme}: contrast meets WCAG AA`, () => {
    const c = (n: string) => v[`--lf-${n}`];
    const pairs: [string, string, number][] = [];
    for (const bg of ["canvas", "surface", "surface-2"]) for (const t of ["text", "text-muted", "text-subtle"]) pairs.push([t, bg, 4.5]);
    pairs.push(["accent-fg", "accent", 4.5], ["border", "canvas", 3], ["focus", "canvas", 3], ["success", "canvas", 4.5], ["danger", "canvas", 4.5]);
    for (const [f, b, min] of pairs) expect(ratio(c(f), c(b)), `${f} on ${b}`).toBeGreaterThanOrEqual(min);
  });
}

it("the shared --base-* groups exist", () => {
  const root = vars(":root");
  for (const p of ["--base-text-xs", "--base-text-3xl", "--base-space-1", "--base-space-10", "--base-radius-sm", "--base-radius-md", "--base-radius-lg", "--base-radius-pill", "--base-dur-fast", "--base-dur-base", "--base-dur-slow", "--base-ease-out"])
    expect(root[p], p).toBeTruthy();
});

it("reduced motion zeroes the .lf-root durations", () => {
  expect(css).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*\.lf-root\s*\{[^}]*--base-dur-fast:\s*0ms/);
});
