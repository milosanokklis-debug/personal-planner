import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { metadata, viewport } from "@/app/layout";

describe("iPhone home screen", () => {
  it("is named Golem, full screen, with the page kept inside the safe area", () => {
    expect(metadata.appleWebApp).toEqual({ capable: true, title: "Golem", statusBarStyle: "black" });
    expect(metadata.other).toEqual({ "apple-mobile-web-app-capable": "yes" });
    expect(viewport.viewportFit).toBeUndefined();
  });

  it("has an opaque 180x180 Apple icon", async () => {
    const icon = sharp(join(process.cwd(), "src/app/apple-icon.png"));
    const { width, height } = await icon.metadata();
    expect([width, height]).toEqual([180, 180]);
    expect((await icon.stats()).isOpaque).toBe(true);
  });
});
