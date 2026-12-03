import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONSOLE_BODY, CONSOLE_MONO } from "@/components/work-mode/bits";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

describe("console font tokens", () => {
  it("defines the console sans and mono tokens and the scope rule", () => {
    expect(css).toMatch(/--font-wm-console-sans:\s*var\(--font-sans\)/);
    expect(css).toMatch(/--font-wm-console-mono:[^;]*ui-monospace/);
    expect(css).toMatch(/\.wm-root \.wm-console\s*\{[^}]*word-spacing:\s*normal/);
  });

  it("exports console type roles without font-stretch", () => {
    expect(CONSOLE_BODY).toContain("font-wm-console-sans");
    expect(CONSOLE_MONO).toContain("font-wm-console-mono");
    expect(`${CONSOLE_BODY} ${CONSOLE_MONO}`).not.toContain("font-stretch");
  });
});
