process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET, POST } from "@/app/api/ops/pm/[id]/route";
import { PATCH } from "@/app/api/ops/projects/[id]/route";
import { clearKanban } from "@/lib/ops/kanban";

const ORIGIN = "https://planner.example.com";
const info = (id: string) => ({ id, lane: "work", kind: "project", name: id, mode: "managed", goal: null, state: "active" });
const message = (seq: number, o = {}) => ({ seq, board_id: "A", kind: "message", job_id: null, text: "Hi", actor: "person:owner", created_at: "2026-12-28T11:00:00Z", read_at: null, reply_to: null, proposal: null, ...o });
const board = (id: string, items: object[] = []) => ({ ...info(id), progress: { open: 0, running: 0, done: 0, total: 0 }, needs_owner: { questions: 0, helpmee: items.length, approvals: 0, items }, pm: null });
const no = (status: number, error: string, detail = error) => () => Response.json({ error, detail }, { status });
const FLAG = { id: "f", job_id: "j1", kind: "helpmee", reason: "PM limit: project manager: had its 20 runs today", set_by: "device:x", set_at: "2026-12-28T01:00:00Z", cleared_at: null, cleared_by: null };

let calls: { method: string; path: string; body: unknown; owner: string | null }[];
let answers: Record<string, () => Response>;
let messages: object[];
const count = (path: string) => calls.filter((c) => c.path === path).length;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const read = (id = "A") => GET(new Request(`${ORIGIN}/api/ops/pm/${id}`), ctx(id));
const write = (path: string, method: string, body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json", "Cf-Access-Jwt-Assertion": "owner-jwt" }, body: JSON.stringify(body) });
const say = (text: unknown, id = "A", origin = ORIGIN) => POST(write(`/api/ops/pm/${id}`, "POST", { text }, origin), ctx(id));
const patch = (body: unknown, origin = ORIGIN) => PATCH(write("/api/ops/projects/A", "PATCH", body, origin), ctx("A"));

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  messages = [];
  answers = {
    "GET /v1/boards": () => Response.json([board("A"), board("B")]),
    "GET /v1/boards/A/chat": () => Response.json({ board: info("A"), messages, memory: [], results: [] }),
    "POST /v1/boards/A/messages": () => Response.json(message(9), { status: 201 }),
    "PATCH /v1/projects/A": () => Response.json({ id: "A" }),
  };
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init: RequestInit = {}) => {
    const path = new URL(String(u)).pathname;
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined, owner: new Headers(init.headers).get("X-Owner-Access-Jwt") });
    return (answers[`${method} ${path}`] ?? no(404, "not_found"))();
  }));
  clearKanban();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the PM chat route", () => {
  it("refuses a signed-out visitor and a foreign origin before any hub call", async () => {
    expect((await say("Hi", "A", "https://evil.test")).status).toBe(403);
    expect((await patch({ goal: "New" }, "https://evil.test")).status).toBe(403);
    s.user = null;
    expect((await read()).status).toBe(401);
    expect((await say("Hi")).status).toBe(401);
    expect((await patch({ goal: "New" })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("reads the chat once per 30 s, and nothing else while no message waits", async () => {
    const res = await read();
    expect(await res.json()).toEqual({ chat: { board: info("A"), messages: [], memory: [], results: [] }, capped: false, readAt: "2026-12-28T12:00:00.000Z" });
    await read();
    expect(calls.map((c) => c.path)).toEqual(["/v1/boards/A/chat"]);
  });

  it("sends a message to the chosen board only, as the owner, and reads the chat anew after it", async () => {
    await read();
    const res = await say(" Hello ");
    expect(res.status).toBe(201);
    expect((await res.json()).seq).toBe(9);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([{ method: "POST", path: "/v1/boards/A/messages", body: { text: "Hello" }, owner: "owner-jwt" }]);
    await read();
    expect(count("/v1/boards/A/chat")).toBe(2);
  });

  it("refuses an empty or too long message before the hub", async () => {
    for (const t of [undefined, 3, "  ", "x".repeat(10_001)]) expect((await say(t)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("passes on that only the owner may write, and the hub's own words for a refusal", async () => {
    answers["POST /v1/boards/A/messages"] = no(403, "forbidden", "only the owner writes to a board's manager");
    const owner = await say("Hi");
    expect([owner.status, await owner.json()]).toEqual([403, { error: "owner_only", detail: "only the owner writes to a board's manager" }]);
    answers["POST /v1/boards/A/messages"] = no(409, "bad_state", "the project is archived");
    const refused = await say("Hi");
    expect([refused.status, await refused.json()]).toEqual([409, { error: "bad_state", detail: "the project is archived" }]);
    answers["POST /v1/boards/A/messages"] = () => new Response("<html>", { status: 403 });
    expect((await say("Hi")).status).toBe(503);
  });

  it("tells an old hub from a board that is gone", async () => {
    const answer = async (id: string) => { const r = await read(id); return [r.status, (await r.json()).error]; };
    expect(await answer("B")).toEqual([503, "old_hub"]);
    expect(await answer("gone")).toEqual([404, "no_board"]);
  });

  it("looks for the daily cap only when a message is unread and the board has a help item", async () => {
    answers["GET /v1/jobs/j1"] = () => Response.json({ id: "j1", flags: [FLAG] });
    messages = [message(1)];
    expect((await (await read()).json()).capped).toBe(false);
    expect(count("/v1/jobs/j1")).toBe(0);
    clearKanban();
    answers["GET /v1/boards"] = () => Response.json([board("A", [{ job_id: "j1", title: "J", kind: "helpmee" }, { job_id: "j2", title: "J2", kind: "question" }])]);
    expect((await (await read()).json()).capped).toBe(true);
    await read();
    expect([count("/v1/jobs/j1"), count("/v1/jobs/j2")]).toEqual([1, 0]);
    clearKanban();
    messages = [message(1, { read_at: "2026-12-28T11:30:00Z" })];
    expect((await (await read()).json()).capped).toBe(false);
    expect(count("/v1/jobs/j1")).toBe(1);
  });

  it("a failed cap check still answers the chat", async () => {
    messages = [message(1)];
    answers["GET /v1/boards"] = no(500, "internal");
    const res = await read();
    expect([res.status, (await res.json()).capped]).toEqual([200, false]);
  });
});

describe("PATCH /api/ops/projects/:id", () => {
  it("saves a goal and limits as the owner", async () => {
    const limits = { rules: { money: "allow" }, notes: ["Ask on Fridays"] };
    expect((await patch({ goal: " New goal ", limits })).status).toBe(200);
    expect(calls).toEqual([{ method: "PATCH", path: "/v1/projects/A", body: { goal: "New goal", limits }, owner: "owner-jwt" }]);
  });

  it("refuses a bad goal or limits before the hub", async () => {
    for (const b of [{ goal: "" }, { goal: 3 }, { goal: "x".repeat(4001) }, { limits: null }, { limits: { rules: { money: "maybe" }, notes: [] } }, { limits: { rules: { bogus: "ask" }, notes: [] } }, { limits: { rules: {}, notes: [3] } }, { limits: { rules: {} } }]) {
      expect((await patch(b)).status, JSON.stringify(b)).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("still sets a label as before", async () => {
    answers["POST /v1/projects/A/label"] = answers["PUT /v1/projects/A/label"] = () => Response.json({ id: "A", label: null });
    await patch({ label: null });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ label: null });
    expect((await patch({ label: 7 })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    expect(calls).toHaveLength(1);
  });
});
