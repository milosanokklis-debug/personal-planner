import { describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }));
vi.mock("next/navigation", () => ({ redirect }));

describe("home", () => {
  it("redirects / to work mode", async () => {
    const { default: Home } = await import("@/app/page");
    expect(() => Home()).toThrow("REDIRECT /ops/work-mode");
    expect(redirect).toHaveBeenCalledWith("/ops/work-mode");
  });
});
