process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
delete process.env.ANTHROPIC_API_KEY;
import { describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => h.user }));
const post = async (body: unknown) => {
  const { POST } = await import("@/app/api/wizard/assistant/route");
  return POST(new Request("https://planner.example.com/api/wizard/assistant", { method: "POST", headers: { origin: "https://planner.example.com", "content-type": "application/json" }, body: JSON.stringify(body) }));
};

describe("POST /api/wizard/assistant fallback", () => {
  it("401 without a session, 400 without text, [] picks when no calendars", async () => {
    migrate(getDb());
    h.user = null;
    expect((await post({ text: "my classes" })).status).toBe(401);
    h.user = { id: "u1" };
    expect((await post({})).status).toBe(400);
    const r = await post({ text: "add my classes" });
    expect(await r.json()).toEqual({ picks: [] });
  });
});
