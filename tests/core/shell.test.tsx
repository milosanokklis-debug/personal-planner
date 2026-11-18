// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ pathname: "/todo" }));
vi.mock("next/navigation", () => ({ usePathname: () => h.pathname, useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
  getCurrentUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));
vi.mock("@/components/shell/run-now-button", () => ({ RunNowButton: () => null, default: () => null }));

afterEach(cleanup);

const sections: [string, string][] = [
  ["Calendar", "/calendar"], ["To-do", "/todo"], ["Goals", "/goals"], ["Accounts", "/accounts"],
  ["Assistant", "/questions"], ["Memory", "/memory"], ["Settings", "/settings"],
];

describe("SidebarNav (AC-8.3)", () => {
  it("AC-8.3 shows all seven sections and marks only the current one aria-current=page", async () => {
    const { SidebarNav } = await import("@/components/shell/sidebar-nav");
    h.pathname = "/goals";
    render(<SidebarNav />);
    for (const [label, href] of sections) {
      const a = screen.getByRole("link", { name: label });
      expect(a.getAttribute("href")).toBe(href);
      if (href === "/goals") expect(a.getAttribute("aria-current")).toBe("page");
      else expect(a.getAttribute("aria-current")).toBeNull();
    }
  });
});

describe("settings page (AC-8.5)", () => {
  beforeEach(() => {
    const db = getDb(); migrate(db);
    db.prepare("DELETE FROM users").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u2','sub-u2','u2@x.test')").run();
    db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES('s2','u2','Asia/Tokyo')").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
    db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES('s1','u1','Europe/Berlin')").run();
  });
  it("AC-8.5 links to /settings/security and shows the user's timezone", async () => {
    const mod = await import("@/app/(app)/settings/page");
    render(await mod.default());
    const link = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/settings/security");
    expect(link).toBeTruthy();
    expect(screen.getByText(/Europe\/Berlin/)).toBeTruthy();
    expect(screen.queryByText(/Asia\/Tokyo/)).toBeNull();
  });
});
