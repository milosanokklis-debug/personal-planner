import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "consoleapi-")), "t.db");
process.env.APP_URL = "https://planner.example.com";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { getDb, migrate } from "@/lib/db";
import { saveAttachment } from "@/lib/attachments/store";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const CONSOLE = { lane: "work", state: "idle", session_id: "s1", reset_at: null, status: null, last_seq: 9, pending: { owner: false, events: 0 }, turn: null };
type Msg = { seq: number; lane: string; role: string; kind: string; body: Record<string, unknown>; created_at: string };

let posts: { path: string; body: { text: string } }[] = [];
let log: Msg[] = [];

beforeAll(() => migrate(getDb()));
beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  posts = [];
  log = [{ seq: 9, lane: "work", role: "console", kind: "text", body: { text: "hi" }, created_at: "2026-11-29T00:00:00Z" }];
  const db = getDb();
  db.prepare("DELETE FROM ops_attachments").run();
  db.prepare("DELETE FROM users").run();
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    const p = url.pathname;
    if (/^\/v1\/consoles\/(work|personal)$/.test(p)) return ok({ ...CONSOLE, lane: p.split("/")[3] });
    if (/\/messages$/.test(p) && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push({ path: p, body });
      const m = { seq: log.length + 9, lane: p.split("/")[3], role: "owner", kind: "text", body, created_at: "2026-11-29T00:00:01Z" };
      log.push(m);
      return ok(m, 201);
    }
    if (/\/messages$/.test(p)) return ok(log);
    return ok({ error: "not_found", detail: "" }, 404);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const ctx = (lane: string) => ({ params: Promise.resolve({ lane }) });
const post = (body: unknown) =>
  new Request(`${ORIGIN}/api/ops/console/work/messages`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });
const send = async (body: unknown) => (await import("@/app/api/ops/console/[lane]/messages/route")).POST(post(body), ctx("work"));
const poll = async () => (await import("@/app/api/ops/console/[lane]/route")).GET(new Request(`${ORIGIN}/api/ops/console/work`), ctx("work"));
const upload = (user: string, name: string, scope: "console" | "concierge" = "console") =>
  saveAttachment(getDb(), user, { name, bytes: new Uint8Array([1, 2, 3]) }, { scope, project: null });

describe("POST /api/ops/console/:lane/messages with attachments", () => {
  it("sends the text with a note to the hub and returns the message with its files; the next poll has them too", async () => {
    const a = upload("u1", "run.sh");
    const res = await send({ text: "hi", attachments: [a.id] });
    expect(res.status).toBe(201);
    expect(posts).toEqual([{ path: "/v1/consoles/work/messages", body: { text: "hi\n[Attachments: run.sh (3 B)]" } }]);
    const files = [{ id: a.id, name: "run.sh", size: 3, mime: "application/octet-stream" }];
    expect((await res.json()).attachments).toEqual(files);
    const snap = await (await poll()).json();
    expect(snap.messages.find((m: Msg) => m.role === "owner").attachments).toEqual(files);
    expect(snap.messages.find((m: Msg) => m.role === "console").attachments).toBeUndefined();
  });

  it("text may be empty when there are files: the note is sent alone", async () => {
    const a = upload("u1", "a.zip");
    expect((await send({ text: "  ", attachments: [a.id] })).status).toBe(201);
    expect(posts[0].body.text).toBe("[Attachments: a.zip (3 B)]");
  });

  it("refuses bad attachments with nothing sent to the hub", async () => {
    const other = upload("u2", "x.bin");
    const concierge = upload("u1", "p.txt", "concierge");
    expect((await send({ text: "hi", attachments: [other.id] })).status).toBe(404);
    expect((await send({ text: "hi", attachments: [concierge.id] })).status).toBe(403);
    expect((await send({ text: "hi", attachments: ["nope"] })).status).toBe(400);
    expect((await send({ text: "" })).status).toBe(400);
    expect((await send({ attachments: [] })).status).toBe(400);
    expect(posts).toEqual([]);
  });

  it("an attachment already sent with another message is refused (409)", async () => {
    const a = upload("u1", "a.bin");
    expect((await send({ text: "one", attachments: [a.id] })).status).toBe(201);
    expect((await send({ text: "two", attachments: [a.id] })).status).toBe(409);
    expect(posts).toHaveLength(1);
  });
});
