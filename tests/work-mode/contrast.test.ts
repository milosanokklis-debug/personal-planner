import { readFileSync, readdirSync } from "node:fs";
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

  // The lane switch in the sidebar: the active lane's tone on its tint over wm-frame.
  it.each(["green", "blue"])("wm-%s on its dim tint over wm-frame (lane switch)", (t) => {
    expect(ratio(tok(`wm-${t}`), over(tok(`wm-${t}-dim`), tok("wm-frame")))).toBeGreaterThanOrEqual(4.5);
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

describe("Work mode: every pair in use (WCAG AA)", () => {
  const backdrop = tok("wm-backdrop");
  const tones = ["green", "amber", "red", "blue"];
  const panels = ["wm-panel", "wm-frame"];

  it.each(["wm-text", "wm-muted", "wm-subtle", ...tones.map((t) => `wm-${t}`)])("%s on wm-backdrop (composer, inputs)", (fg) => {
    expect(ratio(tok(fg), backdrop)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(tones.flatMap((t) => panels.map((bg) => [t, bg])))("wm-%s on its dim tint over %s", (t, bg) => {
    expect(ratio(tok(`wm-${t}`), over(tok(`wm-${t}-dim`), tok(bg)))).toBeGreaterThanOrEqual(4.5);
  });

  it("the placeholder colour (wm-subtle) on wm-backdrop", () => {
    expect(ratio(tok("wm-subtle"), backdrop)).toBeGreaterThanOrEqual(4.5);
  });

  // Input and mic-button edges (WCAG 1.4.11), on the backdrop and the panel they sit in.
  it.each(["wm-backdrop", "wm-panel", "wm-frame"])("the field border on %s", (bg) => {
    expect(ratio(tok("wm-field-border"), tok(bg))).toBeGreaterThanOrEqual(3);
  });

  // Every tinted border class in Work mode (border-wm-red/60 ...) at its alpha, on each surface it can sit on.
  const dir = join(process.cwd(), "src/components/work-mode");
  const used = new Set<string>();
  for (const f of readdirSync(dir)) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/border-wm-(green|amber|red|blue)\/(\d+)/g)) used.add(`${m[1]}/${m[2]}`);
  }
  it("finds the tinted borders", () => expect(used.size).toBeGreaterThan(0));
  it.each([...used].flatMap((u) => ["wm-panel", "wm-frame", "wm-card"].map((bg) => [u, bg])))("border-wm-%s on %s", (u, bg) => {
    const [t, a] = u.split("/");
    expect(ratio(over(tok(`wm-${t}`), tok(bg), +a / 100), tok(bg))).toBeGreaterThanOrEqual(3);
  });
});

// The redesign's lane pairs (DESIGN.md §3e): the active rail item and list row, the signal rail, the brackets and
// text over the grid, in both lanes.
describe("Work mode redesign: lane pairs", () => {
  const lanes = ["blue", "green"];
  it.each(lanes.flatMap((t) => ["wm-text", "wm-muted", `wm-${t}`].map((fg) => [fg, t])))("%s on the %s dim tint over wm-backdrop (rail item)", (fg, t) => {
    expect(ratio(tok(fg), over(tok(`wm-${t}-dim`), tok("wm-backdrop")))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(lanes)("wm-text on the %s dim tint over wm-frame (active list row)", (t) => {
    expect(ratio(tok("wm-text"), over(tok(`wm-${t}-dim`), tok("wm-frame")))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(lanes)("the %s signal rail over wm-frame (UI edge)", (t) => {
    expect(ratio(over(tok(`wm-${t}-rail`), tok("wm-frame")), tok("wm-frame"))).toBeGreaterThanOrEqual(3);
  });
  it.each(lanes)("the %s brackets over wm-card (UI edge)", (t) => {
    expect(ratio(over(tok(`wm-${t}-bracket`), tok("wm-card")), tok("wm-card"))).toBeGreaterThanOrEqual(3);
  });
  it.each(lanes)("wm-subtle over the %s grid on wm-panel", (t) => {
    expect(ratio(tok("wm-subtle"), over(tok(`wm-${t}-grid`), tok("wm-panel")))).toBeGreaterThanOrEqual(4.5);
  });
});

// .ops-dark only re-points app tokens at the --wm-* ones above, so its text pairs are the pairs already tested.
describe(".ops-dark scope", () => {
  const block = /\.ops-dark\s*\{([^}]*)\}/.exec(css)![1];
  it.each([["text", "wm-text"], ["text-muted", "wm-muted"], ["text-subtle", "wm-subtle"], ["surface", "wm-card"], ["surface-2", "wm-card-2"]])("--%s is var(--%s)", (name, target) => {
    expect(new RegExp(`--${name}:\\s*var\\(--${target}\\);`).test(block)).toBe(true);
  });
  it.each([["wm-text", "surface"], ["wm-muted", "surface"], ["wm-subtle", "surface"], ["wm-text", "surface-2"], ["wm-muted", "surface-2"], ["wm-subtle", "surface-2"]])("%s on --%s", (fg, bg) => {
    const alias: Record<string, string> = { surface: "wm-card", "surface-2": "wm-card-2" };
    expect(ratio(tok(fg), tok(alias[bg]))).toBeGreaterThanOrEqual(4.5);
  });
});
