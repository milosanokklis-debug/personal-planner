import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("next/navigation", () => ({ redirect: h.redirect }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000" }) }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));

afterEach(() => vi.unstubAllEnvs());

describe("login landing", () => {
  it("a signed-in local user on /login goes to work mode", async () => {
    vi.stubEnv("LOCAL_USER_EMAIL", "owner@example.test");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    const { default: Login } = await import("@/app/login/page");
    await expect(Login({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT /ops/work-mode");
  });
});
