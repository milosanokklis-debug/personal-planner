// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => { throw new Error("no session"); },
  getCurrentUser: async () => null,
}));

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

type Page = { default: () => React.ReactElement; metadata: { title: unknown } };
const loadPrivacy = async () => (await import("@/app/privacy/page")) as Page;
const loadTerms = async () => (await import("@/app/terms/page")) as Page;

describe("legal pages public (AC-3.1)", () => {
  it("AC-3.1 privacy metadata title and renders with no session", async () => {
    const m = await loadPrivacy();
    expect(m.metadata.title).toBe("Privacy Policy");
    const { container } = render(m.default());
    expect((container.textContent ?? "").length).toBeGreaterThan(100);
  });
  it("AC-3.1 terms metadata title and renders with no session", async () => {
    const m = await loadTerms();
    expect(m.metadata.title).toBe("Terms of Service");
    const { container } = render(m.default());
    expect((container.textContent ?? "").length).toBeGreaterThan(100);
  });
  it("AC-3.1 proxy matcher has no /privacy or /terms entry", async () => {
    await loadPrivacy();
    await loadTerms();
    const { config } = await import("@/proxy");
    const all = JSON.stringify(config.matcher);
    expect(all).not.toContain("/privacy");
    expect(all).not.toContain("/terms");
    const src = readFileSync("src/proxy.ts", "utf8");
    expect(src).not.toMatch(/["']\/(privacy|terms)/);
  });
});

describe("privacy content (AC-3.2)", () => {
  it("AC-3.2 mentions data use, storage, revoke and Limited Use link", async () => {
    vi.stubEnv("SUPPORT_EMAIL", "help@planner.test");
    const m = await loadPrivacy();
    const { container } = render(m.default());
    const text = container.textContent ?? "";
    for (const s of ["gmail.readonly", "Calendar", "Planner", "SQLite", "AES-256-GCM", "revoke", "Third-party access", "Accounts", "Limited Use", "help@planner.test"]) {
      expect(text, s).toContain(s);
    }
    expect(text).toMatch(/Gmail/);
    expect(text).toMatch(/read-only/i);
    expect(text).toMatch(/server/i);
    expect(text).toContain("Your data is never sold, and never shared with anyone except Anthropic for the assistant feature");
    const link = container.querySelector('a[href="https://developers.google.com/terms/api-services-user-data-policy"]');
    expect(link).not.toBeNull();
  });
});

describe("owner fallback (AC-3.3)", () => {
  it("AC-3.3 pages render 'the owner of this server' without SUPPORT_EMAIL", async () => {
    delete process.env.SUPPORT_EMAIL;
    for (const load of [loadPrivacy, loadTerms]) {
      const m = await load();
      const { container, unmount } = render(m.default());
      expect(container.textContent).toContain("the owner of this server");
      unmount();
    }
  });
});

describe("login footer (AC-3.4)", () => {
  it("AC-3.4 login page links to /privacy and /terms", async () => {
    const { default: Login } = await import("@/app/login/page");
    const ui = await Login({ searchParams: Promise.resolve({}) });
    const { container } = render(ui);
    expect(container.querySelector('a[href="/privacy"]')).not.toBeNull();
    expect(container.querySelector('a[href="/terms"]')).not.toBeNull();
  });
});
