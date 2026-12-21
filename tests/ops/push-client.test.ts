import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fb = vi.hoisted(() => ({
  getToken: vi.fn(async () => "fcm-web-1"),
  deleteToken: vi.fn(async () => true),
  initializeApp: vi.fn(() => ({ name: "app" })),
}));
vi.mock("firebase/app", () => ({ initializeApp: fb.initializeApp, getApps: () => [], getApp: vi.fn() }));
vi.mock("firebase/messaging", () => ({ getMessaging: () => ({ m: 1 }), getToken: fb.getToken, deleteToken: fb.deleteToken }));

const CONFIG = { apiKey: "k", authDomain: "p.firebaseapp.com", projectId: "p", messagingSenderId: "1", appId: "1:1:web:a", vapidKey: "vapid" };
const registration = { scope: "/" };
let permission: NotificationPermission;
let answer: NotificationPermission;
let store: Map<string, string>;
let calls: { url: string; method: string; body: unknown }[];
let configured: boolean;

beforeEach(() => {
  permission = "default";
  answer = "granted";
  store = new Map();
  calls = [];
  configured = true;
  fb.getToken.mockClear();
  fb.deleteToken.mockClear();
  vi.stubGlobal("Notification", { get permission() { return permission; }, requestPermission: vi.fn(async () => (permission = answer)) });
  vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(registration) } });
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "GET") return Response.json(configured ? { configured: true, config: CONFIG } : { configured: false });
    return Response.json({ ok: true });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("push client", () => {
  it("status is not_configured when the website has no Firebase config", async () => {
    const { pushStatus } = await import("@/lib/ops/push-client");
    configured = false;
    expect(await pushStatus()).toEqual({ state: "not_configured", config: null });
  });

  it("status is off, then on after enabling; enable POSTs the token once and stores it", async () => {
    const { enablePush, pushStatus } = await import("@/lib/ops/push-client");
    const s = await pushStatus();
    expect(s).toEqual({ state: "off", config: CONFIG });
    expect(await enablePush(s.config!)).toBe("on");
    expect(fb.getToken).toHaveBeenCalledWith({ m: 1 }, { vapidKey: "vapid", serviceWorkerRegistration: registration });
    expect(calls.filter((c) => c.method === "POST")).toEqual([{ url: "/api/ops/push", method: "POST", body: { token: "fcm-web-1" } }]);
    expect((await pushStatus()).state).toBe("on");
  });

  it("a denied permission is blocked and posts nothing", async () => {
    const { enablePush, pushStatus } = await import("@/lib/ops/push-client");
    answer = "denied";
    expect(await enablePush(CONFIG)).toBe("blocked");
    expect(fb.getToken).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect((await pushStatus()).state).toBe("blocked");
  });

  it("a dismissed prompt stays off, not blocked, and posts nothing", async () => {
    const { enablePush } = await import("@/lib/ops/push-client");
    answer = "default";
    expect(await enablePush(CONFIG)).toBe("off");
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("disable deletes the Firebase token and the hub token, then is off", async () => {
    const { disablePush, enablePush, pushStatus } = await import("@/lib/ops/push-client");
    await enablePush(CONFIG);
    expect(await disablePush(CONFIG)).toBe("off");
    expect(fb.deleteToken).toHaveBeenCalledWith({ m: 1 });
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([{ url: "/api/ops/push", method: "DELETE", body: { token: "fcm-web-1" } }]);
    expect((await pushStatus()).state).toBe("off");
  });

  it("a hub failure on enable throws and stores no token", async () => {
    const { enablePush, pushStatus } = await import("@/lib/ops/push-client");
    vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ error: "hub" }, { status: 502 }));
    await expect(enablePush(CONFIG)).rejects.toThrow(/502/);
    expect((await pushStatus()).state).toBe("off");
  });
});
