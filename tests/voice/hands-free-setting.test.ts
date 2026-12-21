// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_START_KEY, readAutoStart, shouldAutoStart } from "@/components/voice/hands-free-setting";

const standalone = (matches: boolean) =>
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: matches && q === "(display-mode: standalone)" })));

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("hands-free auto-start setting", () => {
  it("is off when the key is unset", () => {
    standalone(true);
    expect(readAutoStart()).toBe(false);
    expect(shouldAutoStart()).toBe(false);
  });

  it("auto-starts only when on and opened standalone", () => {
    localStorage.setItem(AUTO_START_KEY, "on");
    standalone(true);
    expect(shouldAutoStart()).toBe(true);
    standalone(false);
    expect(shouldAutoStart()).toBe(false);
    localStorage.setItem(AUTO_START_KEY, "off");
    standalone(true);
    expect(shouldAutoStart()).toBe(false);
  });

  it("gives false when localStorage throws", () => {
    standalone(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(shouldAutoStart()).toBe(false);
  });
});
