process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
  opts: [] as unknown[],
}));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>, opts?: unknown) => (h.opts.push(opts), { ok: true, value: await fn(h.client) }),
  hubFailureResponse: () => Response.json({ error: "hub" }, { status: 502 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = {
  FIREBASE_WEB_API_KEY: "k", FIREBASE_WEB_AUTH_DOMAIN: "p.firebaseapp.com", FIREBASE_WEB_PROJECT_ID: "p",
  FIREBASE_WEB_MESSAGING_SENDER_ID: "1", FIREBASE_WEB_APP_ID: "1:1:web:a", FIREBASE_WEB_VAPID_KEY: "vapid",
};
const req = (method: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/push`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  h.client = { registerPush: vi.fn(async () => ({ id: "t1", platform: "web", name: null, created_at: "x" })), unregisterPush: vi.fn(async () => ({ ok: true })) };
  h.opts = [];
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/ops/push", () => {
  it("GET returns the Firebase web config with the VAPID key when all six are set", async () => {
    const { GET } = await import("@/app/api/ops/push/route");
    const r = await GET();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      configured: true,
      config: { apiKey: "k", authDomain: "p.firebaseapp.com", projectId: "p", messagingSenderId: "1", appId: "1:1:web:a", vapidKey: "vapid" },
    });
  });

  it("GET says not configured when one is missing, and needs a session", async () => {
    const { GET } = await import("@/app/api/ops/push/route");
    vi.stubEnv("FIREBASE_WEB_APP_ID", "");
    expect(await (await GET()).json()).toEqual({ configured: false });
    h.user = null;
    expect((await GET()).status).toBe(401);
  });

  it("POST registers the token with the hub as platform web, as the owner", async () => {
    const { POST } = await import("@/app/api/ops/push/route");
    const q = req("POST", { token: "fcm-1", name: "Pixel" });
    const r = await POST(q);
    expect(r.status).toBe(200);
    expect(h.client.registerPush).toHaveBeenCalledWith({ token: "fcm-1", platform: "web", name: "Pixel" });
    expect(h.opts).toEqual([{ ownerFrom: q }]);
  });

  it("POST refuses a foreign origin, a missing token and no session without calling the hub", async () => {
    const { POST } = await import("@/app/api/ops/push/route");
    expect((await POST(req("POST", { token: "fcm-1" }, "https://evil.test"))).status).toBe(403);
    expect((await POST(req("POST", { token: "" }))).status).toBe(400);
    h.user = null;
    expect((await POST(req("POST", { token: "fcm-1" }))).status).toBe(401);
    expect(h.client.registerPush).not.toHaveBeenCalled();
  });

  it("DELETE unregisters the token; a foreign origin gets 403", async () => {
    const { DELETE } = await import("@/app/api/ops/push/route");
    expect((await DELETE(req("DELETE", { token: "fcm-1" }, "https://evil.test"))).status).toBe(403);
    expect(h.client.unregisterPush).not.toHaveBeenCalled();
    expect((await DELETE(req("DELETE", { token: "fcm-1" }))).status).toBe(200);
    expect(h.client.unregisterPush).toHaveBeenCalledWith("fcm-1");
  });
});
