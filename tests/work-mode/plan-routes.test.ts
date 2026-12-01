process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

// v3.25: the website's PLAN routes pass through to the hub client.
const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>) => ({ ok: true, value: await fn(h.client) }),
  hubFailureResponse: () => Response.json({ error: "hub" }, { status: 502 }),
}));

const ORIGIN = "https://planner.example.com";
const JOB: Job = {
  id: "J1", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "review",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: null,
  drive: "plan", merge_allowed_at: null, merge_allowed_by: null, chat: { last_seq: 0, unread_owner: 0, read_seq: 0 },
};
const MSG = { seq: 4, job_id: "J1", role: "owner", kind: "text", body: { text: "use D1" }, actor: "service:web", created_at: "2026-12-01T00:00:00Z" };
const ctx = { params: Promise.resolve({ id: "J1" }) };
const post = (path: string, body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  h.client = {
    postJobChat: vi.fn(async () => MSG),
    jobChat: vi.fn(async () => [MSG]),
    allowMerge: vi.fn(async () => ({ ...JOB, merge_allowed_at: "2026-12-01T00:00:00Z", merge_allowed_by: "service:web" })),
    setDrive: vi.fn(async () => ({ ...JOB, state: "draft", drive: "auto" })),
  };
});

describe("v3.25 PLAN API routes", () => {
  it("AC-9.2 POST chat calls postJobChat with the text", async () => {
    const { POST } = await import("@/app/api/ops/jobs/[id]/chat/route");
    const r = await POST(post("/api/ops/jobs/J1/chat", { text: " use D1 " }), ctx);
    expect(r.status).toBe(201);
    expect(h.client.postJobChat).toHaveBeenCalledWith("J1", "use D1");
    expect(await r.json()).toMatchObject({ seq: 4 });
  });

  it("AC-9.2 POST chat refuses empty text, a foreign origin and no session, without calling the hub", async () => {
    const { POST } = await import("@/app/api/ops/jobs/[id]/chat/route");
    expect((await POST(post("/api/ops/jobs/J1/chat", { text: "  " }), ctx)).status).toBe(400);
    expect((await POST(post("/api/ops/jobs/J1/chat", { text: "x" }, "https://evil.test"), ctx)).status).toBe(403);
    h.user = null;
    expect((await POST(post("/api/ops/jobs/J1/chat", { text: "x" }), ctx)).status).toBe(401);
    expect(h.client.postJobChat).not.toHaveBeenCalled();
  });

  it("AC-9.2 GET chat reads forward from after", async () => {
    const { GET } = await import("@/app/api/ops/jobs/[id]/chat/route");
    const r = await GET(new Request(`${ORIGIN}/api/ops/jobs/J1/chat?after=3`), ctx);
    expect(r.status).toBe(200);
    expect(h.client.jobChat).toHaveBeenCalledWith("J1", { after: 3 });
    expect(await r.json()).toEqual([MSG]);
    expect((await GET(new Request(`${ORIGIN}/api/ops/jobs/J1/chat?after=x`), ctx)).status).toBe(400);
  });

  it("AC-9.2 POST allow-merge calls allowMerge and answers with the job view", async () => {
    const { POST } = await import("@/app/api/ops/jobs/[id]/allow-merge/route");
    const r = await POST(post("/api/ops/jobs/J1/allow-merge", {}), ctx);
    expect(r.status).toBe(200);
    expect(h.client.allowMerge).toHaveBeenCalledWith("J1", undefined);
    expect((await r.json()).plan).toMatchObject({ drive: "plan", mergeAllowedAt: "2026-12-01T00:00:00Z" });
  });

  it("AC-9.2 POST drive calls setDrive with plan or auto only", async () => {
    const { POST } = await import("@/app/api/ops/jobs/[id]/drive/route");
    const r = await POST(post("/api/ops/jobs/J1/drive", { drive: "auto" }), ctx);
    expect(r.status).toBe(200);
    expect(h.client.setDrive).toHaveBeenCalledWith("J1", "auto");
    expect((await POST(post("/api/ops/jobs/J1/drive", { drive: "x" }), ctx)).status).toBe(400);
  });
});
