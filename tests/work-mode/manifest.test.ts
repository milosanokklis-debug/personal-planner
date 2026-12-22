import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import RootLayout, { viewport } from "@/app/layout";

type Icon = { src: string; sizes: string; type: string; purpose?: string };

const pub = (path: string) => readFileSync(join(process.cwd(), "public", path));
const manifest = () => JSON.parse(pub("manifest.webmanifest").toString()) as Record<string, string> & { icons: Icon[] };

describe("PWA manifest", () => {
  it("test_d1a96931_manifest", () => {
    const m = manifest();
    expect(m).toMatchObject({ name: "Golem", short_name: "Golem", start_url: "/ops/voice", display: "standalone" });
    expect([m.theme_color, m.background_color]).toEqual([viewport.themeColor, viewport.themeColor]);
    for (const [sizes, purpose] of [["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]]) {
      expect(m.icons).toContainEqual(expect.objectContaining({ sizes, purpose, type: "image/png" }));
    }
  });

  it("points every icon at a PNG of the size it declares", () => {
    for (const icon of manifest().icons) {
      const png = pub(icon.src);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src).toBe(icon.sizes);
    }
  });

  it("is linked exactly once, with the login cookie", () => {
    const html = renderToStaticMarkup(createElement(RootLayout, null, "page"));
    const links = html.match(/<link[^>]*rel="manifest"[^>]*>/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('href="/manifest.webmanifest"');
    expect(links[0]).toContain('crossorigin="use-credentials"');
  });
});
