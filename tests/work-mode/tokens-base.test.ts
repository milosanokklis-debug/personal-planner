import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const cwd = process.cwd();
const css = readFileSync(join(cwd, "src/app/globals.css"), "utf8");
const decl = (name: string) => new RegExp(`^\\s*--${name}:\\s*([^;]+);`, "m").exec(css)?.[1].trim();

describe("work motion and radius tokens come from the shared base", () => {
  it.each([
    ["wm-dur-hover", "var(--base-dur-fast)"],
    ["wm-dash-radius", "var(--base-radius-sm)"],
  ])("--%s is %s", (name, ref) => {
    expect(decl(name)).toBe(ref);
  });

  // No base token has these values (200ms, 320ms and base-ease-out differ), so they stay literal, with a comment.
  it.each(["wm-dur-enter", "wm-dur-draw", "wm-ease-enter"])("--%s is a literal, explained in a comment", (name) => {
    expect(decl(name)).not.toMatch(/var\(/);
    expect(css).toContain("Literals: no base duration or ease equals these");
  });
});

describe("work colour set", () => {
  it.each(["blue", "green", "amber"])("every --wm-%s-{rail,tick,grid,bracket,glow} is the base colour at an alpha", (t) => {
    const hex = decl(`wm-${t}`)!;
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
    for (const v of ["rail", "tick", "grid", "bracket", "glow"]) {
      expect(decl(`wm-${t}-${v}`), `--wm-${t}-${v}`).toMatch(new RegExp(`^rgb\\(${rgb} / [\\d.]+\\)$`));
    }
  });

  it(".ops-dark does not redefine a --wm-* token", () => {
    const block = /\.ops-dark\s*\{([^}]*)\}/.exec(css)![1];
    expect(block).not.toMatch(/--wm-[\w-]+\s*:/);
  });
});

describe("no hard-coded colour in work-mode code", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  const sources = [
    ...files(join(cwd, "src/components/work-mode")),
    ...files(join(cwd, "src/app/(work-mode)")),
    join(cwd, "src/lib/ops/lane.ts"),
  ].filter((f) => /\.(tsx?|css)$/.test(f));
  const palette = /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|shadow)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/;
  const literal = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

  it("finds the files", () => expect(sources.length).toBeGreaterThan(20));
  it.each(sources.map((f) => [f.slice(cwd.length + 1), f]))("%s", (_n, f) => {
    const text = readFileSync(f, "utf8");
    expect(text).not.toMatch(palette);
    expect(text).not.toMatch(literal);
  });
});
