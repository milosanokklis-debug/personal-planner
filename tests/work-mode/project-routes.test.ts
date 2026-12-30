process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { HubError } from "@ops-hub/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached, clearKanban } from "@/lib/ops/kanban";

// Projects phase 4, step 2: the site's project routes check origin and session, validate the body, then call the hub.
const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>) => {
    try {
      return { ok: true, value: await fn(h.client) };
    } catch (e) {
      if (!(e instanceof HubError)) throw e;
      return { ok: false, reason: "hub_error", status: e.status, error: e.error, detail: e.detail };
    }
  },
  hubFailureResponse: () => Response.json({ error: "hub" }, { status: 502 }),
}));

const ORIGIN = "https://planner.example.com";
const P = { id: "P1", lane: "work", title: "Billing" };
const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const id = { params: Promise.resolve({ id: "P1" }) };
const sect = { params: Promise.resolve({ id: "P1", key: "webhooks" }) };

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  h.client = {
    listProjects: vi.fn(async () => [P]),
    createProject: vi.fn(async () => P),
    getProject: vi.fn(async () => P),
    setProjectState: vi.fn(async () => P),
    setProjectDrive: vi.fn(async () => P),
    retrySection: vi.fn(async () => P),
    skipSection: vi.fn(async () => P),
    startSections: vi.fn(async () => P),
    createProjectJob: vi.fn(async () => ({ id: "J9" })),
  };
});

const routes = async () => ({
  list: await import("@/app/api/ops/projects/route"),
  one: await import("@/app/api/ops/projects/[id]/route"),
  state: await import("@/app/api/ops/projects/[id]/state/route"),
  drive: await import("@/app/api/ops/projects/[id]/drive/route"),
  retry: await import("@/app/api/ops/projects/[id]/sections/[key]/retry/route"),
  skip: await import("@/app/api/ops/projects/[id]/sections/[key]/skip/route"),
  jobs: await import("@/app/api/ops/projects/[id]/jobs/route"),
});

const noHubCalls = () => {
  for (const f of Object.values(h.client)) expect(f).not.toHaveBeenCalled();
};

describe("project API routes", () => {
  it("step 2: a foreign origin is 403 on every write, before the hub", async () => {
    const r = await routes();
    const evil = "https://evil.test";
    expect((await r.list.POST(req("POST", "/api/ops/projects", {}, evil))).status).toBe(403);
    expect((await r.state.POST(req("POST", "/api/ops/projects/P1/state", { state: "paused" }, evil), id)).status).toBe(403);
    expect((await r.drive.POST(req("POST", "/api/ops/projects/P1/drive", { drive: "auto" }, evil), id)).status).toBe(403);
    expect((await r.retry.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/retry", {}, evil), sect)).status).toBe(403);
    expect((await r.skip.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/skip", {}, evil), sect)).status).toBe(403);
    expect((await r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", idempotency_key: "k" }, evil), id)).status).toBe(403);
    noHubCalls();
  });

  it("step 2: no session is 401 on every route, before the hub", async () => {
    const r = await routes();
    h.user = null;
    expect((await r.list.GET(req("GET", "/api/ops/projects?lane=work"))).status).toBe(401);
    expect((await r.list.POST(req("POST", "/api/ops/projects", {}))).status).toBe(401);
    expect((await r.one.GET(req("GET", "/api/ops/projects/P1"), id)).status).toBe(401);
    expect((await r.state.POST(req("POST", "/api/ops/projects/P1/state", { state: "paused" }), id)).status).toBe(401);
    expect((await r.drive.POST(req("POST", "/api/ops/projects/P1/drive", { drive: "auto" }), id)).status).toBe(401);
    expect((await r.retry.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/retry", {}), sect)).status).toBe(401);
    expect((await r.skip.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/skip", {}), sect)).status).toBe(401);
    expect((await r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", idempotency_key: "k" }), id)).status).toBe(401);
    noHubCalls();
  });

  it("step 2: a bad body is 400 and never reaches the hub", async () => {
    const r = await routes();
    const bad = async (res: Promise<Response>) => expect((await res).status).toBe(400);
    await bad(r.state.POST(req("POST", "/api/ops/projects/P1/state", { state: "bogus" }), id));
    await bad(r.state.POST(req("POST", "/api/ops/projects/P1/state", { state: "done" }), id));
    await bad(r.drive.POST(req("POST", "/api/ops/projects/P1/drive", { drive: "x" }), id));
    await bad(r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { prompt: "p", idempotency_key: "k" }), id));
    await bad(r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", idempotency_key: "k" }), id));
    await bad(r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", repo: "not a repo", idempotency_key: "k" }), id));
    await bad(r.list.GET(req("GET", "/api/ops/projects")));
    await bad(r.list.GET(req("GET", "/api/ops/projects?lane=all")));
    const project = { lane: "work", title: "Billing", proposal: "Move invoices", repos: ["acme/api"], idempotency_key: "k" };
    await bad(r.list.POST(req("POST", "/api/ops/projects", { ...project, lane: "both" })));
    await bad(r.list.POST(req("POST", "/api/ops/projects", { ...project, title: " " })));
    await bad(r.list.POST(req("POST", "/api/ops/projects", { ...project, proposal: "" })));
    await bad(r.list.POST(req("POST", "/api/ops/projects", { ...project, repos: ["acme"] })));
    await bad(r.list.POST(req("POST", "/api/ops/projects", { ...project, repos: Array.from({ length: 11 }, (_, i) => `acme/r${i}`) })));
    await bad(r.retry.POST(req("POST", "/api/ops/projects/P1/sections/BAD KEY/retry", {}), { params: Promise.resolve({ id: "P1", key: "BAD KEY" }) }));
    noHubCalls();
  });

  it("step 2: valid requests call the matching client method with the id, key and body", async () => {
    const r = await routes();
    const list = await r.list.GET(req("GET", "/api/ops/projects?lane=personal"));
    expect(list.status).toBe(200);
    expect(h.client.listProjects).toHaveBeenCalledWith({ lane: "personal" });
    expect(await list.json()).toEqual([P]);

    const created = await r.list.POST(req("POST", "/api/ops/projects", { lane: "work", title: " Billing ", proposal: "Move invoices", repos: ["acme/api", "acme/web"], idempotency_key: "k1" }));
    expect(created.status).toBe(201);
    expect(h.client.createProject).toHaveBeenCalledWith({ lane: "work", title: "Billing", proposal: "Move invoices", repos: ["acme/api", "acme/web"], idempotency_key: "k1" });

    expect((await r.one.GET(req("GET", "/api/ops/projects/P1"), id)).status).toBe(200);
    expect(h.client.getProject).toHaveBeenCalledWith("P1");

    for (const state of ["active", "paused", "archived"]) {
      expect((await r.state.POST(req("POST", "/api/ops/projects/P1/state", { state }), id)).status).toBe(200);
      expect(h.client.setProjectState).toHaveBeenLastCalledWith("P1", state);
    }
    for (const drive of ["plan", "auto"]) {
      expect((await r.drive.POST(req("POST", "/api/ops/projects/P1/drive", { drive }), id)).status).toBe(200);
      expect(h.client.setProjectDrive).toHaveBeenLastCalledWith("P1", drive);
    }
    expect((await r.retry.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/retry", {}), sect)).status).toBe(200);
    expect(h.client.retrySection).toHaveBeenCalledWith("P1", "webhooks");
    expect((await r.skip.POST(req("POST", "/api/ops/projects/P1/sections/webhooks/skip", {}), sect)).status).toBe(200);
    expect(h.client.skipSection).toHaveBeenCalledWith("P1", "webhooks");

    const job = await r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "Rename table", prompt: "Rename invoices", idempotency_key: "k2" }), id);
    expect(job.status).toBe(201);
    expect(h.client.createProjectJob).toHaveBeenLastCalledWith("P1", { title: "Rename table", prompt: "Rename invoices", idempotency_key: "k2" });
    await r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", repo: "acme/web", idempotency_key: "k3" }), id);
    expect(h.client.createProjectJob).toHaveBeenLastCalledWith("P1", { title: "t", prompt: "p", repo: "acme/web", idempotency_key: "k3" });
    await r.jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", priority: 0, idempotency_key: "k4" }), id);
    expect(h.client.createProjectJob).toHaveBeenLastCalledWith("P1", { title: "t", prompt: "p", priority: 0, idempotency_key: "k4" });
  });

  it("a project job's priority that is not 0 to 3 is 400 before the hub", async () => {
    const { jobs } = await routes();
    for (const priority of [4, -1, "high", "1", 1.5, null]) {
      const res = await jobs.POST(req("POST", "/api/ops/projects/P1/jobs", { title: "t", prompt: "p", priority, idempotency_key: "k" }), id);
      expect(res.status, String(priority)).toBe(400);
      expect(await res.json()).toEqual({ error: "priority must be 0, 1, 2 or 3" });
    }
    noHubCalls();
  });

  it("passes mode managed to the hub; an unknown mode and a managed workspace are 400 before the hub", async () => {
    const { list } = await routes();
    const base = { lane: "work", title: "Billing", proposal: "P", repos: [], idempotency_key: "k1" };
    for (const body of [{ ...base, mode: "auto" }, { ...base, kind: "workspace", mode: "managed" }])
      expect((await list.POST(req("POST", "/api/ops/projects", body))).status, JSON.stringify(body)).toBe(400);
    noHubCalls();
    expect((await list.POST(req("POST", "/api/ops/projects", { ...base, mode: "managed" }))).status).toBe(201);
    expect(h.client.createProject).toHaveBeenCalledWith({ ...base, mode: "managed" });
  });

  it("step 6: start posts 1 to 50 distinct valid section keys to the hub; anything else is 400 before the hub", async () => {
    const start = await import("@/app/api/ops/projects/[id]/sections/start/route");
    const post = (body: unknown, origin?: string) => start.POST(req("POST", "/api/ops/projects/P1/sections/start", body, origin), id);
    expect((await post({ keys: ["a"] }, "https://evil.test")).status).toBe(403);
    for (const body of [{}, { keys: [] }, { keys: "a" }, { keys: ["a", "a"] }, { keys: ["BAD KEY"] }, { keys: [1] }, { keys: Array.from({ length: 51 }, (_, i) => `k${i}`) }])
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    noHubCalls();
    h.user = null;
    expect((await post({ keys: ["a"] })).status).toBe(401);
    noHubCalls();
    h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
    const ok = await post({ keys: ["a", "b"] });
    expect(ok.status).toBe(200);
    expect(h.client.startSections).toHaveBeenCalledWith("P1", ["a", "b"]);
    expect(await ok.json()).toEqual(P);
  });

  const archive = async () => (await routes()).state.POST(req("POST", "/api/ops/projects/P1/state", { state: "archived" }), id);

  it("a refused state change answers with the hub's own reason", async () => {
    h.client.setProjectState.mockRejectedValue(new HubError(409, "bad_state", "the project is no longer active"));
    const res = await archive();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "bad_state", detail: "the project is no longer active" });
  });

  it("a state change drops the kept board reads", async () => {
    clearKanban();
    h.client.listBoards = vi.fn(async () => []);
    const read = () => cached("boards", (c) => c.listBoards()).value;
    await read();
    await read();
    expect(h.client.listBoards).toHaveBeenCalledTimes(1);
    expect((await archive()).status).toBe(200);
    await read();
    expect(h.client.listBoards).toHaveBeenCalledTimes(2);
  });
});
