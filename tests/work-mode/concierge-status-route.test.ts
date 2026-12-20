import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: { id: "u1" } as null | { id: string }, usage: [] as string[], jobs: 0 }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }) }));
vi.mock("@/lib/ops/hub", () => ({ withHub: async (fn: (c: unknown) => Promise<unknown>) => ({ ok: true, value: await fn({}) }), hubFailureResponse: () => new Response(null, { status: 502 }) }));
vi.mock("@/lib/ops/jobs-gate", () => ({ gatedJobs: async () => (h.jobs++, []) }));
vi.mock("@/lib/ops/work-mode-usage", () => ({ fetchLaneUsage: async (_c: unknown, lane: string) => (h.usage.push(lane), { summaries: { 1: { totals: { cost_usd: 2 } }, 7: null } }) }));

const route = () => import("@/app/api/ops/concierge/status/route");
const get = (q = "") => new Request(`https://planner.example.com/api/ops/concierge/status${q}`);

beforeEach(() => {
  h.user = { id: "u1" };
  h.usage = [];
  h.jobs = 0;
});

describe("GET /api/ops/concierge/status", () => {
  it("reads the shared jobs once for all lanes and no usage unless costs are asked", async () => {
    const r = await (await route()).GET(get());
    expect(r.status).toBe(200);
    expect((await r.json()).details.map((d: { lane: string }) => d.lane)).toEqual(["personal", "work", "hub"]);
    expect(h.jobs).toBe(1);
    expect(h.usage).toEqual([]);
  });

  it("reads usage only for the named lanes when costs=1", async () => {
    const body = await (await (await route()).GET(get("?lanes=personal&costs=1"))).json();
    expect(h.usage).toEqual(["personal"]);
    expect(body.details).toHaveLength(1);
    expect(body.spoken).toMatch(/\$2\.00/);
  });

  it("a bad lane is 400 and no session is 401, both with no hub read", async () => {
    expect((await (await route()).GET(get("?lanes=work,other"))).status).toBe(400);
    h.user = null;
    expect((await (await route()).GET(get())).status).toBe(401);
    expect(h.jobs).toBe(0);
  });
});
