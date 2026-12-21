import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type Handler = (e: unknown) => void;

function load(windows: { url: string; focus: ReturnType<typeof vi.fn> }[] = []) {
  const handlers: Record<string, Handler> = {};
  const cached: string[] = [];
  const cache = { addAll: vi.fn(async (urls: string[]) => void cached.push(...urls)), put: vi.fn(), match: vi.fn() };
  const registration = { showNotification: vi.fn(async () => {}) };
  const clients = { claim: vi.fn(), matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => null) };
  const self = { addEventListener: (t: string, fn: Handler) => (handlers[t] = fn), location: { origin: "https://x.test" }, skipWaiting: vi.fn(), clients, registration };
  const caches = { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn(), match: vi.fn() };
  vm.runInNewContext(readFileSync(join(process.cwd(), "public/sw.js"), "utf8"), { self, caches, fetch: vi.fn(() => Promise.resolve({})), URL, Promise });
  return { handlers, cached, cache, registration, clients };
}

const fetchEvent = (url: string, method = "GET", mode = "same-origin") => ({ request: { url, method, mode }, respondWith: vi.fn() });

describe("service worker", () => {
  it("precaches only the shell list on install", async () => {
    const { handlers, cached } = load();
    let done: Promise<unknown> = Promise.resolve();
    handlers.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(cached.length).toBeGreaterThan(0);
    for (const u of cached) expect(u).not.toMatch(/\/api\//);
  });

  it("does not intercept /api/ requests or non-GET", () => {
    const { handlers } = load();
    const api = fetchEvent("https://x.test/api/ops/x");
    const post = fetchEvent("https://x.test/icons/icon-192.png", "POST");
    const cross = fetchEvent("https://other.test/icons/icon-192.png");
    for (const e of [api, post, cross]) {
      handlers.fetch(e);
      expect(e.respondWith).not.toHaveBeenCalled();
    }
  });

  it("handles an app-shell GET", () => {
    const { handlers } = load();
    const e = fetchEvent("https://x.test/icons/icon-192.png");
    handlers.fetch(e);
    expect(e.respondWith).toHaveBeenCalled();
  });

  const waiting = () => {
    let done: Promise<unknown> = Promise.resolve();
    return { waitUntil: (p: Promise<unknown>) => (done = p), done: () => done };
  };
  const pushEvent = (payload: unknown) => {
    const w = waiting();
    return { ...w, data: { json: () => (payload instanceof Error ? (() => { throw payload; })() : payload) } };
  };
  const clickEvent = (link: unknown) => ({ ...waiting(), notification: { data: { link }, close: vi.fn() } });

  it("shows a push with its title, body and tag, keeping the link", async () => {
    const { handlers, registration } = load();
    const e = pushEvent({ data: { title: "Personal job needs you", body: "Which DB?", link: "/ops/jobs/1", notification_id: "n1" } });
    handlers.push(e);
    await e.done();
    expect(registration.showNotification).toHaveBeenCalledWith("Personal job needs you", expect.objectContaining({ body: "Which DB?", tag: "n1", data: { link: "/ops/jobs/1" } }));
  });

  it("always shows a notification, even for a push it cannot read", async () => {
    const { handlers, registration } = load();
    const e = pushEvent(new SyntaxError("bad json"));
    handlers.push(e);
    await e.done();
    expect(registration.showNotification).toHaveBeenCalledTimes(1);
  });

  it("a click focuses an open window on the link, else opens it", async () => {
    const open = { url: "https://x.test/ops/jobs/1", focus: vi.fn(async () => {}) };
    const a = load([{ url: "https://x.test/ops/voice", focus: vi.fn() }, open]);
    const e1 = clickEvent("/ops/jobs/1");
    a.handlers.notificationclick(e1);
    await e1.done();
    expect(e1.notification.close).toHaveBeenCalled();
    expect(open.focus).toHaveBeenCalled();
    expect(a.clients.openWindow).not.toHaveBeenCalled();
    const b = load();
    const e2 = clickEvent("/ops/jobs/1");
    b.handlers.notificationclick(e2);
    await e2.done();
    expect(b.clients.openWindow).toHaveBeenCalledWith("/ops/jobs/1");
  });

  it("a link off this origin opens /ops/voice", async () => {
    for (const link of ["https://evil.example/", "//evil.example/x", undefined]) {
      const { handlers, clients } = load();
      const e = clickEvent(link);
      handlers.notificationclick(e);
      await e.done();
      expect(clients.openWindow).toHaveBeenCalledWith("/ops/voice");
    }
  });
});
