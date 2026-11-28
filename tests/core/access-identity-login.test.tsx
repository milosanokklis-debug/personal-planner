// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ gate: { kind: "off" } as { kind: string; email?: string }, user: null as null | { id: string } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "planner.example.com" }) }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => s.user }));
vi.mock("@/lib/auth/access", () => ({ accessApplies: () => s.gate.kind !== "off", accessGate: async () => s.gate }));

beforeEach(() => {
  s.gate = { kind: "off" };
  s.user = null;
});
afterEach(() => cleanup());

async function renderLogin(params: Record<string, string> = {}) {
  const { default: Login } = await import("@/app/login/page");
  const { container } = render(await Login({ searchParams: Promise.resolve(params) }));
  return container.querySelector('[role="alert"]')?.textContent ?? null;
}

describe("/login explains an Access / Google mismatch instead of looping", () => {
  it("AC-2.4 error=access_mismatch shows that the Google account must match the Cloudflare Access email", async () => {
    const msg = await renderLogin({ error: "access_mismatch" });
    expect(msg).toMatch(/Cloudflare Access/);
    expect(msg).toMatch(/Google/);
    expect(msg).not.toBe("Sign-in failed. Please try again.");
  });

  it("AC-2.5 a valid Access sign-in with no account names the Access email and says to continue with Google as it", async () => {
    s.gate = { kind: "ok", email: "student@school.edu" };
    const msg = await renderLogin();
    expect(msg).toContain("student@school.edu");
    expect(msg).toMatch(/Continue with Google/);
  });

  it("AC-2.5 no alert without Access, or when the Access email already has an account", async () => {
    expect(await renderLogin()).toBeNull();
    s.gate = { kind: "ok", email: "student@school.edu" };
    s.user = { id: "u1" };
    expect(await renderLogin()).toBeNull();
  });
});
