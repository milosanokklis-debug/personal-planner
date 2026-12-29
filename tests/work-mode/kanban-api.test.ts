process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET } from "@/app/api/ops/kanban/[id]/route";
import { GET as overview } from "@/app/api/ops/overview/route";
import { POST } from "@/app/api/ops/jobs/[id]/priority/route";
import { clearKanban } from "@/lib/ops/kanban";

const ORIGIN = "https://planner.example.com";
const BOARD = { board: { id: "proj-2", lane: "work", kind: "project", name: "Billing", mode: "managed", goal: null, state: "active" }, jobs: {} };
const LIST = [{ ...BOARD.board, progress: { open: 1, running: 0, done: 0, total: 1 }, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] }, pm: null }];
const HUB_LIST = ["personal", "hub"].map((lane) => ({ ...LIST[0], id: `general-${lane}`, lane, kind: "standing", name: "General", mode: null }));
const no = (status: number, error: string) => () => Response.json({ error, detail: error }, { status });

let calls: { method: string; path: string; body: unknown; owner: string | null }[];
let answers: Record<string, () => Response | Promise<Response>>;
const count = (path: string) => calls.filter((c) => c.path === path).length;

const read = (id = "proj-2") => GET(new Request(`${ORIGIN}/api/ops/kanban/${id}`), { params: Promise.resolve({ id }) });
const write = (body: unknown, origin = ORIGIN) =>
  POST(new Request(`${ORIGIN}/api/ops/jobs/j1/priority`, { method: "POST", headers: { origin, "content-type": "application/json", "Cf-Access-Jwt-Assertion": "owner-jwt" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "j1" }) });

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  answers = { "/v1/boards": () => Response.json([...HUB_LIST, ...LIST]), "/v1/boards/proj-2": () => Response.json(BOARD), "/v1/jobs/j1/priority": () => Response.json({ id: "j1", priority: 1, prompt: "long" }) };
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init: RequestInit = {}) => {
    const path = new URL(String(u)).pathname;
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(String(init.body)) : undefined, owner: new Headers(init.headers).get("X-Owner-Access-Jwt") });
    return (answers[path] ?? no(404, "not_found"))();
  }));
  clearKanban();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /api/ops/kanban/:id", () => {
  it("answers 401 with no session and does not call the hub", async () => {
    s.user = null;
    expect((await read()).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("answers the board, the boards of its lane only, and when they were read", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ board: BOARD, boards: LIST, readAt: "2026-12-28T12:00:00.000Z" });
  });

  it("reads the hub once for calls within 30 s, joined ones too, and again after that", async () => {
    await Promise.all([read(), read()]);
    vi.setSystemTime(new Date("2026-12-28T12:00:29Z"));
    expect((await (await read()).json()).readAt).toBe("2026-12-28T12:00:00.000Z");
    expect([count("/v1/boards"), count("/v1/boards/proj-2")]).toEqual([1, 1]);
    vi.setSystemTime(new Date("2026-12-28T12:00:30Z"));
    await read();
    expect([count("/v1/boards"), count("/v1/boards/proj-2")]).toEqual([2, 2]);
  });

  it("shares the list of boards between boards", async () => {
    answers["/v1/boards/general-work"] = () => Response.json({ board: { ...BOARD.board, id: "general-work" }, jobs: {} });
    await read();
    await read("general-work");
    expect(count("/v1/boards")).toBe(1);
  });

  it("a board of another lane comes with its own lane's boards, and the overview still gets all of them", async () => {
    answers["/v1/boards/general-hub"] = () => Response.json({ board: { ...BOARD.board, id: "general-hub", lane: "hub" }, jobs: {} });
    expect((await (await read("general-hub")).json()).boards.map((b: { id: string }) => b.id)).toEqual(["general-hub"]);
    expect((await (await overview()).json()).boards.map((b: { id: string }) => b.id)).toEqual(["general-personal", "general-hub", "proj-2"]);
    expect(count("/v1/boards")).toBe(1);
  });

  it("does not cache an error", async () => {
    answers["/v1/boards/proj-2"] = no(503, "unavailable");
    expect((await read()).status).toBe(502);
    answers["/v1/boards/proj-2"] = () => Response.json(BOARD);
    expect((await read()).status).toBe(200);
  });

  it("a hub without boards is an old hub", async () => {
    answers = {};
    const res = await read();
    expect([res.status, await res.json()]).toEqual([503, { error: "old_hub" }]);
  });

  it("an unknown board is 404", async () => {
    const res = await read("nope");
    expect([res.status, await res.json()]).toEqual([404, { error: "no_board" }]);
  });

  it("a hub that is not configured or does not answer is 503", async () => {
    answers["/v1/boards"] = () => { throw new TypeError("fetch failed"); };
    const down = await read();
    expect([down.status, await down.json()]).toEqual([503, { error: "hub_unavailable" }]);
    vi.stubEnv("OPS_HUB_URL", "");
    clearKanban();
    const off = await read();
    expect([off.status, await off.json()]).toEqual([503, { error: "hub_not_configured" }]);
  });
});

describe("POST /api/ops/jobs/:id/priority", () => {
  it("a foreign origin is 403 and no session is 401, before the hub", async () => {
    expect((await write({ priority: 1 }, "https://evil.test")).status).toBe(403);
    s.user = null;
    expect((await write({ priority: 1 })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("a priority that is not 0 to 3 is 400 before the hub", async () => {
    for (const body of [{ priority: 4 }, { priority: "1" }, { priority: -1 }, { priority: 1.5 }, { priority: null }, {}]) expect((await write(body)).status, JSON.stringify(body)).toBe(400);
    expect(calls).toEqual([]);
  });

  it("sets it as the owner and answers the id and the priority", async () => {
    for (const priority of [0, 1]) expect((await write({ priority })).status).toBe(200);
    expect(await (await write({ priority: 1 })).json()).toEqual({ id: "j1", priority: 1 });
    expect(calls[0]).toEqual({ method: "POST", path: "/v1/jobs/j1/priority", body: { priority: 0 }, owner: "owner-jwt" });
  });

  it("a read after a change calls the hub again", async () => {
    await read();
    await write({ priority: 1 });
    await read();
    expect(count("/v1/boards/proj-2")).toBe(2);
  });

  it("a read that started before a change does not fill the cache", async () => {
    let answer: (r: Response) => void = () => {};
    answers["/v1/boards/proj-2"] = () => new Promise<Response>((ok) => { answer = ok; });
    const early = read();
    await vi.waitFor(() => expect(count("/v1/boards/proj-2")).toBe(1));
    await write({ priority: 1 });
    answer(Response.json({ ...BOARD, jobs: { ready: [] } }));
    await early;
    answers["/v1/boards/proj-2"] = () => Response.json(BOARD);
    expect((await (await read()).json()).board).toEqual(BOARD);
  });

  it("the hub's 409 passes through, and the next read is fresh", async () => {
    await read();
    answers["/v1/jobs/j1/priority"] = no(409, "bad_state");
    const res = await write({ priority: 1 });
    expect([res.status, await res.json()]).toEqual([409, { error: "bad_state" }]);
    await read();
    expect(count("/v1/boards/proj-2")).toBe(2);
  });
});
