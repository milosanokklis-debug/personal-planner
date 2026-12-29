process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET as readChat, POST as say } from "@/app/api/ops/pm/[id]/route";
import { GET as readBoard } from "@/app/api/ops/pm/[id]/log/route";
import { GET as readLane } from "@/app/api/ops/pm/log/route";
import { clearKanban } from "@/lib/ops/kanban";
import { NOW, UNRECORDED, boardInfo, boardLog, entry } from "./pm-log-fixtures";

const ORIGIN = "https://planner.example.com";
const no = (status: number, error: string) => () => Response.json({ error, detail: error }, { status });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const board = (id = "A", query = "") => readBoard(new Request(`${ORIGIN}/api/ops/pm/${id}/log${query}`), ctx(id));
const lane = (query = "?lane=work") => readLane(new Request(`${ORIGIN}/api/ops/pm/log${query}`));
const chat = () => readChat(new Request(`${ORIGIN}/api/ops/pm/A`), ctx("A"));
const status = async (r: Promise<Response>) => { const x = await r; return [x.status, (await x.json()).error]; };

let calls: string[];
let answers: Record<string, () => Response>;
const count = (path: string) => calls.filter((c) => c === path).length;
beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  const page = { board: boardInfo("A"), health: UNRECORDED, entries: [], older: null, newest: "7" };
  answers = {
    "/v1/boards": () => Response.json([{ ...boardInfo("B"), pm: null }]),
    "/v1/boards/A/pm-log": () => Response.json(page),
    "/v1/boards/A/pm-log?after=7": () => Response.json(page),
    "/v1/boards/A/pm-log?before=17-3": () => Response.json(page),
    "/v1/boards/A/chat": () => Response.json({ board: boardInfo("A"), messages: [], memory: [], results: [] }),
    "/v1/pm-log?lane=work": () => Response.json({ lane: "work", boards: [], entries: [], older: null, newest: "7" }),
    "/v1/pm-log?lane=work&after=7": () => Response.json({ lane: "work", boards: [], entries: [], older: null, newest: "7" }),
    "/v1/boards/A/messages": () => Response.json({ seq: 9 }, { status: 201 }),
  };
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const { pathname, search } = new URL(String(u));
    calls.push(pathname + search);
    return (answers[pathname + search] ?? no(404, "not_found"))();
  }));
  clearKanban();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("AC-6.3 the PM log routes", () => {
  it("refuse a signed-out visitor before any hub call", async () => {
    s.user = null;
    expect([(await board()).status, (await lane()).status]).toEqual([401, 401]);
    expect(calls).toEqual([]);
  });

  it("read each page once per 30 s for every tab together, and tell when", async () => {
    const r = await (await board()).json();
    expect([r.readAt, r.newest]).toEqual([NOW, "7"]);
    await board();
    await board("A", "?after=7");
    await board("A", "?before=17-3");
    expect((await (await lane()).json()).readAt).toBe(NOW);
    await lane("?lane=work&after=7");
    await lane("?lane=work&after=7");
    expect(calls).toEqual(["/v1/boards/A/pm-log", "/v1/boards/A/pm-log?after=7", "/v1/boards/A/pm-log?before=17-3", "/v1/pm-log?lane=work", "/v1/pm-log?lane=work&after=7"]);
  });

  it("take one lane and one cursor, and refuse the rest before the hub", async () => {
    for (const q of ["", "?lane=all", "?lane=work&after=x", "?lane=work&after=1&before=1-1"]) expect((await lane(q)).status, q).toBe(400);
    for (const q of ["?after=1-1", "?before=1", "?after=1&before=1-1"]) expect((await board("A", q)).status, q).toBe(400);
    expect(calls).toEqual([]);
  });

  it("tell an old hub from a board that is gone and a hub that is down", async () => {
    expect(await status(board("B"))).toEqual([503, "old_hub"]);
    expect(await status(board("gone"))).toEqual([404, "no_board"]);
    delete answers["/v1/pm-log?lane=work"];
    expect(await status(lane())).toEqual([503, "old_hub"]);
    answers["/v1/boards/A/pm-log"] = no(500, "internal");
    expect((await board()).status).toBe(502);
  });

  it("read the logs anew after the owner's message, and the chat after a new entry only", async () => {
    await chat();
    await board("A", "?after=7");
    await chat();
    expect(count("/v1/boards/A/chat")).toBe(1);
    await say(new Request(`${ORIGIN}/api/ops/pm/A`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ text: "Hi" }) }), ctx("A"));
    answers["/v1/boards/A/pm-log?after=7"] = () => { const { readAt: _, ...page } = boardLog([entry(8)]); return Response.json(page); };
    await chat();
    await board("A", "?after=7");
    await chat();
    await board("A", "?after=7");
    await chat();
    expect([count("/v1/boards/A/pm-log?after=7"), count("/v1/boards/A/chat")]).toEqual([2, 3]);
  });
});
