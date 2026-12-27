import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://golem.example.com");
  vi.stubEnv("LOCAL_USER_EMAIL", "");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", "");
  vi.stubEnv("ACCESS_AUD", "");
});
afterEach(() => vi.unstubAllEnvs());

const open = (headers: Record<string, string> = {}) =>
  proxy(new NextRequest("https://golem.example.com/ops/work-mode/workflow", { headers: { host: "golem.example.com", ...headers } }));

it("a signed-out visitor to the Workflow page is sent to sign in", async () => {
  const res = await open();
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toBe("https://golem.example.com/login");
});

it("a visitor with a session is let through to the page's own check", async () => {
  const res = await open({ cookie: `session=${"a".repeat(43)}` });
  expect(res.status).toBe(200);
});
