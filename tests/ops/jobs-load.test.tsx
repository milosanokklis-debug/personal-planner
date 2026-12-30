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
let jobsStatus = 200;
beforeEach(() => {
  jobsStatus = 200;
  vi.resetModules();
  Object.assign(process.env, ENV);
  urls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const raw = typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url;
    urls.push(raw);
    const url = new URL(raw, "http://planner.test");
    if (url.pathname === "/v1/changes") return Response.json({ seq: 7, changed: url.searchParams.get("since") !== "7" });
    if (url.pathname === "/v1/jobs") {
      if (jobsStatus !== 200) return Response.json({ error: "internal", detail: "boom" }, { status: jobsStatus });
      await new Promise((r) => setTimeout(r, 5));
      return Response.json([job()]);
    }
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

  it("AC-5.5 GET /api/ops/jobs/:id?eta=1 adds the ETA; no session is 401 and no hub call", async () => {
    const { GET } = await import("@/app/api/ops/jobs/[id]/route");
    const ctx = { params: Promise.resolve({ id: "X" }) };
    const ask = () => GET(new Request("http://planner.test/api/ops/jobs/X?eta=1"), ctx);
    expect(((await (await ask()).json()) as { job: { eta: { kind: string } } }).job.eta.kind).toBeTypeOf("string");
    urls = [];
    h.user = null;
    expect((await ask()).status).toBe(401);
    expect(urls).toEqual([]);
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
    await waitFor(() => expect(urls).toContain("/api/ops/jobs/X?eta=1"));
    expect(urls).not.toContain("/api/ops/jobs");
  });
});

describe("one shared, change-gated jobs read", () => {
  const lists = () => urls.filter((u) => u.startsWith("https://hub.test/v1/jobs") && !u.startsWith("https://hub.test/v1/jobs/")).length;
  const T0 = Date.parse("2026-12-05T12:00:00Z");

  it("concurrent loadJobs() calls share one hub read; the Work Mode gate shares the same list", async () => {
    const { loadJobs } = await import("@/lib/ops/jobs");
    const all = await Promise.all(Array.from({ length: 5 }, () => loadJobs()));
    for (const r of all) expect(r.ok && r.value.map((j) => j.id)).toEqual(["X"]);
    expect(lists()).toBe(1);
    const { withHub } = await import("@/lib/ops/hub");
    const { gatedJobs } = await import("@/lib/ops/jobs-gate");
    await withHub((c) => gatedJobs(c));
    expect(lists()).toBe(1);
  });

  it("no change 60 s later: no new list; after 1800 s: one full read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(T0);
      const { loadJobs } = await import("@/lib/ops/jobs");
      await loadJobs();
      vi.setSystemTime(T0 + 60_000);
      await loadJobs();
      expect(lists()).toBe(1);
      vi.setSystemTime(T0 + 1_800_000);
      await loadJobs();
      expect(lists()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed read is not kept: the next call reads again", async () => {
    const { loadJobs } = await import("@/lib/ops/jobs");
    jobsStatus = 500;
    expect((await loadJobs()).ok).toBe(false);
    jobsStatus = 200;
    expect((await loadJobs()).ok).toBe(true);
    expect(lists()).toBe(2);
  });
});
