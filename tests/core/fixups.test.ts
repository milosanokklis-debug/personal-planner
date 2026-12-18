// Proxy cookie/matcher fixups (the 2FA-specific FIX-1/FIX-2 blocks were removed with 2FA).
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "http://localhost:3000";
beforeEach(() => {
  vi.stubEnv("PLANNER_ENABLED", "1");
  process.env.APP_URL = ORIGIN;
});

describe("FIX-3", () => {
  const TOKEN = "A".repeat(20) + "b_-" + "9".repeat(20);
  async function run() {
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest(`${ORIGIN}/calendar`, { headers: { cookie: `session=${TOKEN}` } }));
    return res.headers.getSetCookie().find((c) => c.startsWith("session="))!;
  }

  it("FIX-3 proxy cookie flags: HttpOnly, SameSite=lax, Max-Age, Path, no Secure over http", async () => {
    expect(TOKEN).toHaveLength(43);
    const c = await run();
    expect(c).toContain(`session=${TOKEN}`);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=lax/i);
    expect(c).toContain("Max-Age=2592000");
    expect(c).toContain("Path=/");
    expect(c).not.toMatch(/Secure/i);
  });

  it("FIX-3 proxy cookie flags: Secure when APP_URL is https", async () => {
    process.env.APP_URL = "https://planner.example.com";
    expect(await run()).toMatch(/Secure/i);
  });

  it("FIX-3 matcher is a literal array", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(join(process.cwd(), "src/proxy.ts"), "utf8");
    expect(text).toContain("matcher: [");
    expect(text).not.toContain("flatMap");
    expect(text).not.toContain(".concat");
  });
});
