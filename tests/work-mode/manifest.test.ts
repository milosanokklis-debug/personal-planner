import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

const m = manifest();
const icons = m.icons ?? [];

describe("PWA manifest", () => {
  it("starts standalone at /ops/voice with theme and background colours", () => {
    expect(m.start_url).toBe("/ops/voice");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBeTruthy();
    expect(m.background_color).toBeTruthy();
  });

  it("has 192 and 512 PNG icons for purpose any, and a 512 maskable PNG", () => {
    for (const sizes of ["192x192", "512x512"]) {
      expect(icons.some((i) => i.sizes === sizes && i.type === "image/png" && (i.purpose ?? "any") === "any")).toBe(true);
    }
    expect(icons.some((i) => i.sizes === "512x512" && i.type === "image/png" && i.purpose === "maskable")).toBe(true);
  });

  it("points every icon at a file under public/", () => {
    for (const i of icons) expect(existsSync(join(process.cwd(), "public", i.src))).toBe(true);
  });
});
