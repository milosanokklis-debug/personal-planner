// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const job = (over: Partial<Job> = {}): Job => ({
  id: "X", lane: "personal", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
});

let urls: string[] = [];
beforeEach(() => {
  vi.resetModules();
  Object.assign(process.env, ENV);
  urls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const raw = typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url;
    urls.push(raw);
    const url = new URL(raw, "http://planner.test");
    if (url.pathname === "/v1/jobs/X") return Response.json(job());
    if (url.pathname.startsWith("/v1/jobs/")) return Response.json({ error: "not_found", detail: "no job" }, { status: 404 });
    if (url.pathname === "/api/ops/jobs/X") return Response.json({ job: job({ state: "review" }) });
    return Response.json([]);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("one job is read by id, never through the job list", () => {
  it("loadJob(id) calls GET /v1/jobs/:id and never lists jobs; an unknown id is a hub 404", async () => {
    const { loadJob } = (await import("@/lib/ops/jobs")) as { loadJob?: (id: string) => Promise<{ ok: boolean; value?: Job }> };
    expect(loadJob).toBeTypeOf("function");
    if (!loadJob) return;
    const r = await loadJob("X");
    expect(r.ok && r.value?.id).toBe("X");
    expect(urls.map((u) => new URL(u).pathname)).toEqual(["/v1/jobs/X"]);
    const missing = await loadJob("nope");
    expect(missing).toMatchObject({ ok: false, reason: "hub_error", status: 404 });
  });

  it("GET /api/ops/jobs/:id answers {job} from the hub's GET /v1/jobs/:id; no session is 401", async () => {
    const route = "@/app/api/ops/jobs/[id]/route";
    const { GET } = (await import(/* @vite-ignore */ route).catch(() => ({}))) as { GET?: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> };
    expect(GET, "GET /api/ops/jobs/:id route").toBeTypeOf("function");
    if (!GET) return;
    const ctx = { params: Promise.resolve({ id: "X" }) };
    const res = await GET(new Request("http://planner.test/api/ops/jobs/X"), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { job: Job }).job.id).toBe("X");
    expect(urls.some((u) => new URL(u).pathname === "/v1/jobs")).toBe(false);
    h.user = null;
    expect((await GET(new Request("http://planner.test/api/ops/jobs/X"), ctx)).status).toBe(401);
    h.user = { id: "u1" };
  });

  it("the job page's live view polls /api/ops/jobs/:id, not the whole list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { JobLive } = await import("@/components/ops/job-detail");
      render(<JobLive initial={job()} />);
      await vi.advanceTimersByTimeAsync(30_000);
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(urls).toContain("/api/ops/jobs/X"));
    expect(urls).not.toContain("/api/ops/jobs");
  });
});
