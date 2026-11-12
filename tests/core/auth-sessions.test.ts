// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error("REDIRECT:" + url);
  },
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/settings/security",
}));
vi.mock("@/components/shell/run-now-button", () => ({ RunNowButton: () => null }));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "sess-")), "t.db");
  process.env.APP_URL = ORIGIN;
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
afterEach(cleanup);
beforeEach(() => {
  process.env.ALLOWED_EMAILS = "me@example.com,you@example.com";
  jar.clear();
  for (const t of ["auth_sessions", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g-1','me@example.com')").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u2','g-2','you@example.com')").run();
  seed("s-a", "u1", "tok-a", "Firefox on Linux");
  seed("s-b", "u1", "tok-b", "Safari on iPhone");
  seed("s-x", "u2", "tok-x", "Other user's browser");
  jar.set("session", "tok-a");
});

function seed(id: string, userId: string, token: string, ua: string) {
  db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,user_agent) VALUES(?,?,?,?,?)").run(
    id, userId, sha256(token), new Date(Date.now() + DAY).toISOString(), ua);
}
const ids = (uid = "u1") =>
  (db.prepare("SELECT id FROM auth_sessions WHERE user_id=? ORDER BY id").all(uid) as { id: string }[]).map((r) => r.id);
// Absolute file path: the `@/` alias only resolves through vite's import analysis, which a
// non-literal specifier bypasses. Non-literal so the file still loads while the route is missing;
// the import runs per call and fails there, naming the path.
const ROUTE_PATH = resolve(process.cwd(), "src/app/api/auth/sessions/route.ts");
const route = () => import(/* @vite-ignore */ ROUTE_PATH);
const get = async () =>
  (await route()).GET(new NextRequest(`${ORIGIN}/api/auth/sessions`, { headers: { cookie: "session=tok-a" } }));
const post = async (body: unknown, origin: string | null = ORIGIN) => {
  const headers: Record<string, string> = { cookie: "session=tok-a", "content-type": "application/json" };
  if (origin) headers.origin = origin;
  return (await route()).POST(
    new NextRequest(`${ORIGIN}/api/auth/sessions`, { method: "POST", headers, body: JSON.stringify(body) }),
  );
};

describe("GET /api/auth/sessions", () => {
  it("AC-1.5 lists only the caller's sessions with the current one marked", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as unknown;
    expect(Array.isArray(body)).toBe(true);
    const list = body as Record<string, unknown>[];
    expect(list.map((s) => s.id).sort()).toEqual(["s-a", "s-b"]);
    const a = list.find((s) => s.id === "s-a")!;
    const b = list.find((s) => s.id === "s-b")!;
    expect(a).toMatchObject({ userAgent: "Firefox on Linux", current: true });
    expect(b).toMatchObject({ userAgent: "Safari on iPhone", current: false });
    for (const s of list) {
      expect(Object.keys(s).sort()).toEqual(["createdAt", "current", "id", "lastSeenAt", "userAgent"]);
    }
    expect(JSON.stringify(list)).not.toContain("token");
  });

  it("AC-1.5 no session -> 401", async () => {
    jar.clear();
    const res = await (await route()).GET(new NextRequest(`${ORIGIN}/api/auth/sessions`));
    expect(res.status).toBe(401);
  });
});

describe("POST /api/auth/sessions", () => {
  it("AC-1.5 {id} revokes that own row only", async () => {
    const res = await post({ id: "s-b" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(ids("u1")).toEqual(["s-a"]);
    expect(ids("u2")).toEqual(["s-x"]);
  });

  it("AC-1.5 {allOthers:true} keeps only the current session and other users' sessions", async () => {
    const res = await post({ allOthers: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(ids("u1")).toEqual(["s-a"]);
    expect(ids("u2")).toEqual(["s-x"]);
  });

  it("AC-1.5 another user's session id -> 404 and nothing deleted", async () => {
    const res = await post({ id: "s-x" });
    expect(res.status).toBe(404);
    expect(ids("u2")).toEqual(["s-x"]);
    expect(ids("u1")).toEqual(["s-a", "s-b"]);
  });

  it("AC-1.5 cross-origin POST -> 403 and nothing deleted", async () => {
    const res = await post({ id: "s-b" }, "https://evil.example");
    expect(res.status).toBe(403);
    expect(ids("u1")).toEqual(["s-a", "s-b"]);
  });

  it("AC-1.5 no session -> 401", async () => {
    jar.clear();
    const res = await (await route()).POST(
      new NextRequest(`${ORIGIN}/api/auth/sessions`, { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ id: "s-b" }) }),
    );
    expect(res.status).toBe(401);
    expect(ids("u1")).toEqual(["s-a", "s-b"]);
  });

  it("AC-1.5 POST with no Origin header -> 403 and nothing deleted", async () => {
    const res = await post({ id: "s-b" }, null);
    expect(res.status).toBe(403);
    expect(ids("u1")).toEqual(["s-a", "s-b"]);
    expect(ids("u2")).toEqual(["s-x"]);
  });

  it.each([
    ["empty body {}", {}],
    ["{allOthers:false}", { allOthers: false }],
  ])("AC-1.5 %s -> 4xx and no rows deleted", async (_n, body) => {
    const res = await post(body);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(ids("u1")).toEqual(["s-a", "s-b"]);
    expect(ids("u2")).toEqual(["s-x"]);
  });
});

describe("Settings > Security UI", () => {
  it("AC-1.6 shows a Signed-in devices card with revoke buttons and no 2FA UI", async () => {
    const { default: SecurityPage } = await import("@/app/(app)/settings/security/page");
    render(await SecurityPage());
    expect(screen.getByText("Signed-in devices")).toBeTruthy();
    expect(screen.getByText(/Firefox on Linux/)).toBeTruthy();
    expect(screen.getByText(/Safari on iPhone/)).toBeTruthy();
    expect(screen.queryByText(/Other user's browser/)).toBeNull();
    expect(screen.getAllByRole("button", { name: /revoke|sign out/i })).toHaveLength(1);
    expect(document.body.textContent ?? "").not.toMatch(/2fa|two-factor|authenticator|recovery|trusted/i);
  });

  it("AC-1.6 current device row has a 'this device' marker and no revoke button", async () => {
    const { default: SecurityPage } = await import("@/app/(app)/settings/security/page");
    render(await SecurityPage());
    // Smallest ancestor of the text that does not also contain the other device's text.
    const rowOf = (mine: string, other: string) => {
      let el: HTMLElement = screen.getByText(new RegExp(mine));
      while (el.parentElement && !(el.parentElement.textContent ?? "").includes(other)) el = el.parentElement;
      return el;
    };
    const current = rowOf("Firefox on Linux", "Safari on iPhone");
    const other = rowOf("Safari on iPhone", "Firefox on Linux");
    expect(current.textContent ?? "").toMatch(/this device/i);
    expect(within(current).queryAllByRole("button", { name: /revoke|sign out/i })).toHaveLength(0);
    expect(within(other).getAllByRole("button", { name: /revoke|sign out/i })).toHaveLength(1);
    expect(other.textContent ?? "").not.toMatch(/this device/i);
  });

  it("AC-1.6 settings page links to \"Security & devices\"", async () => {
    const { default: SettingsPage } = await import("@/app/(app)/settings/page");
    render(await SettingsPage());
    const link = screen.getByRole("link", { name: "Security & devices" });
    expect(link.getAttribute("href")).toBe("/settings/security");
    expect(document.body.textContent ?? "").not.toMatch(/2FA/);
  });
});
