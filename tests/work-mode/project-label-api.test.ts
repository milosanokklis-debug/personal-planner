process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseProjectLabel } from "@/lib/ops/projects";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
  opts: [] as unknown[],
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>, opts?: unknown) => {
    h.opts.push(opts);
    return { ok: true, value: await fn(h.client) };
  },
  hubFailureResponse: () => Response.json({ error: "hub" }, { status: 502 }),
}));

const ORIGIN = "https://planner.example.com";
const P = { id: "P1", label: "done" };
const id = { params: Promise.resolve({ id: "P1" }) };
const patch = async (body: unknown, origin = ORIGIN) => {
  const { PATCH } = await import("@/app/api/ops/projects/[id]/route");
  const req = new Request(`${ORIGIN}/api/ops/projects/P1`, { method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { res: await PATCH(req, id), req };
};

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  h.client = { setProjectLabel: vi.fn(async () => P) };
  h.opts = [];
});

describe("parseProjectLabel (step 4a)", () => {
  it("accepts the presets, a custom label (trimmed, lowercased) and null", () => {
    for (const l of ["ongoing", "paused", "done", "archived"]) expect(parseProjectLabel(l)).toEqual({ ok: true, value: l });
    expect(parseProjectLabel(" My Thing ")).toEqual({ ok: true, value: "my thing" });
    expect(parseProjectLabel(null)).toEqual({ ok: true, value: null });
    expect(parseProjectLabel("x".repeat(24))).toEqual({ ok: true, value: "x".repeat(24) });
  });

  it("rejects 25+ characters, punctuation, an empty label, a non-string and a missing label", () => {
    for (const bad of ["x".repeat(25), "nope!", "", "  ", "-x", 5, undefined, ["done"]]) expect(parseProjectLabel(bad).ok, String(bad)).toBe(false);
  });
});

describe("PATCH /api/ops/projects/:id (step 4b)", () => {
  it("a foreign origin is 403 and no session is 401, before the hub", async () => {
    expect((await patch({ label: "done" }, "https://evil.test")).res.status).toBe(403);
    h.user = null;
    expect((await patch({ label: "done" })).res.status).toBe(401);
    expect(h.client.setProjectLabel).not.toHaveBeenCalled();
  });

  it("a bad label is 400 before the hub", async () => {
    for (const body of [{ label: "nope!" }, { label: "x".repeat(25) }, {}]) expect((await patch(body)).res.status, JSON.stringify(body)).toBe(400);
    expect(h.client.setProjectLabel).not.toHaveBeenCalled();
  });

  it("a good label calls setProjectLabel with the owner forwarded from the request", async () => {
    const { res, req } = await patch({ label: "Done" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(P);
    expect(h.client.setProjectLabel).toHaveBeenCalledWith("P1", "done");
    expect(h.opts).toEqual([{ ownerFrom: req }]);
    await patch({ label: null });
    expect(h.client.setProjectLabel).toHaveBeenLastCalledWith("P1", null);
  });
});
