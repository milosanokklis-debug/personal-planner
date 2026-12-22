import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const section = readFileSync("docs/phone-voice.md", "utf8").split(/^## /m).find((s) => s.startsWith("1. "))!;
const part = (name: string) => section.split(/^### /m).find((s) => s.startsWith(name)) ?? "";

describe("docs/phone-voice.md install steps", () => {
  it("has an Android part and an iPhone part", () => {
    expect(part("Android")).toContain("Install app");
    expect(part("iPhone")).toContain("Add to Home Screen");
  });

  it("has a fallback that bypasses only the install files", () => {
    const fallback = part("If ");
    const paths = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/apple-icon.png"];
    for (const path of paths) expect(fallback).toContain(path);
    expect(fallback).not.toContain("/sw.js");
  });
});
