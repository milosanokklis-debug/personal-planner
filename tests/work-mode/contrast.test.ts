import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// WCAG 2.x contrast for the token pairs the ops pages and Work mode use, read from globals.css (not copies).
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const root = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
const tokens = new Map([...root.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

type RGBA = [number, number, number, number];
function parse(v: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgb = /^rgb\((\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\)$/.exec(v);
  if (rgb) return [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 1 : +rgb[4]];
  throw new Error(`cannot parse colour ${v}`);
}
const tok = (name: string): RGBA => {
  const v = tokens.get(name);
  if (!v) throw new Error(`no token --${name}`);
  return parse(v);
};
/** `fg` at `alpha` (times its own alpha) over an opaque `bg`. */
const over = (fg: RGBA, bg: RGBA, alpha = 1): RGBA => {
  const a = fg[3] * alpha;
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1) as RGBA;
};
const lum = ([r, g, b]: RGBA) => {
  const ch = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};
const ratio = (a: RGBA, b: RGBA) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("contrast (WCAG AA, 4.5:1)", () => {
  const card = tok("wm-card");
  const surfaces = ["wm-card", "wm-card-2", "wm-panel", "wm-frame"];

  it.each(surfaces.flatMap((bg) => ["wm-text", "wm-muted", "wm-subtle"].map((fg) => [fg, bg])))("%s on %s", (fg, bg) => {
    expect(ratio(tok(fg), tok(bg))).toBeGreaterThanOrEqual(4.5);
  });

  // Tile values, chart labels and links: each tone on the card.
  it.each(["wm-green", "wm-amber", "wm-red", "wm-blue"])("%s on wm-card", (fg) => {
    expect(ratio(tok(fg), card)).toBeGreaterThanOrEqual(4.5);
  });

  // StatusPill: the tone on its own dim tint, composited over the card (and the second card colour).
  it.each(["green", "amber", "red", "blue"].flatMap((t) => [[t, "wm-card"], [t, "wm-card-2"]]))("wm-%s on its dim tint over %s", (t, bg) => {
    expect(ratio(tok(`wm-${t}`), over(tok(`wm-${t}-dim`), tok(bg)))).toBeGreaterThanOrEqual(4.5);
  });

  // The app tokens that stay inside .ops-dark (Jobs and devices): danger/success pills at 10 %, links and alerts.
  it.each([["danger", 0.1], ["success", 0.1], ["danger", 0], ["accent", 0]] as const)("%s text on its %s tint over wm-card", (name, alpha) => {
    expect(ratio(tok(name), over(tok(name), card, alpha))).toBeGreaterThanOrEqual(4.5);
  });

  // Sent chat bubbles and the solid blue buttons in Work mode.
  it("wm-frame text on solid wm-blue", () => {
    expect(ratio(tok("wm-frame"), tok("wm-blue"))).toBeGreaterThanOrEqual(4.5);
  });

  it("the primary button label on the accent", () => {
    expect(ratio(tok("canvas"), tok("accent"))).toBeGreaterThanOrEqual(4.5);
  });

  // Focus rings and state indicators are UI edges: 3:1.
  it("the focus ring (wm-blue) on the panel and card", () => {
    for (const bg of ["wm-panel", "wm-card"]) expect(ratio(tok("wm-blue"), tok(bg))).toBeGreaterThanOrEqual(3);
  });
});
