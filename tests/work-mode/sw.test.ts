import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type Handler = (e: unknown) => void;

function load() {
  const handlers: Record<string, Handler> = {};
  const cached: string[] = [];
  const cache = { addAll: vi.fn(async (urls: string[]) => void cached.push(...urls)), put: vi.fn(), match: vi.fn() };
  const self = { addEventListener: (t: string, fn: Handler) => (handlers[t] = fn), location: { origin: "https://x.test" }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } };
  const caches = { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn(), match: vi.fn() };
  vm.runInNewContext(readFileSync(join(process.cwd(), "public/sw.js"), "utf8"), { self, caches, fetch: vi.fn(() => Promise.resolve({})), URL, Promise });
  return { handlers, cached, cache };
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
});
