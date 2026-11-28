import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opschat-errors-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const ENV = { CONCIERGE_URL: "https://concierge.test", CONCIERGE_ACCESS_CLIENT_ID: "kid-SECRETID", CONCIERGE_ACCESS_CLIENT_SECRET: "ksecret-SECRETVAL" };
// What the concierge answers next: a status and a raw body, or a network error.
let answer: { status: number; body: string; type?: string } | "down" = { status: 200, body: "{}" };
let delivered: string[] = [];

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  Object.assign(process.env, ENV);
  db.prepare("DELETE FROM ops_chat_messages").run();
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  delivered = [];
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (answer === "down") throw new TypeError("fetch failed");
    const body = JSON.parse(String(init?.body)) as { text: string };
    if (answer.status === 200) {
      delivered.push(body.text);
      return Response.json({ reply: `re: ${body.text}` });
    }
    return new Response(answer.body, { status: answer.status, headers: { "content-type": answer.type ?? "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const chat = async () => import("@/lib/ops/chat");
const row = (id: string) => db.prepare("SELECT state, last_error, attempts FROM ops_chat_messages WHERE id=?").get(id) as { state: string; last_error: string | null; attempts: number };

describe("concierge errors", () => {
  it("AC-6.1 a 502 {error:model_failed} keeps the message queued with that error, and after 60 tries fails it so the next goes", async () => {
    const { postMessage, flushUser } = await chat();
    answer = { status: 502, body: JSON.stringify({ error: "model_failed" }) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await postMessage(db, U, "m-1", "stuck");
    expect(row("m-1")).toMatchObject({ state: "queued", last_error: "model_failed" });
    await postMessage(db, U, "m-2", "next");
    db.prepare("UPDATE ops_chat_messages SET attempts=59 WHERE id='m-1'").run();
    await flushUser(db, U);
    expect(row("m-1")).toMatchObject({ state: "failed", last_error: "model_failed" });
    answer = { status: 200, body: "" };
    await flushUser(db, U);
    expect(delivered).toEqual(["next"]);
  });

  it("AC-6.2 a 502 page from the tunnel, a 500/503/530 or a network error stays queued however many tries", async () => {
    const { postMessage, flushUser } = await chat();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: (typeof answer)[] = [
      { status: 502, body: "<html>Bad gateway</html>", type: "text/html" },
      { status: 502, body: JSON.stringify({ error: "<script>" }) },
      { status: 500, body: JSON.stringify({ error: "boom" }) },
      { status: 503, body: "" },
      { status: 530, body: "" },
      "down",
    ];
    for (const [i, a] of cases.entries()) {
      answer = a;
      db.prepare("DELETE FROM ops_chat_messages").run();
      await postMessage(db, U, `d-${i}`, "hello");
      db.prepare("UPDATE ops_chat_messages SET attempts=500").run();
      await flushUser(db, U);
      expect(row(`d-${i}`).state, `case ${i}`).toBe("queued");
    }
  });

  it("AC-6.3 a failed send writes one stderr line with the message id and reason, never the Access id or secret", async () => {
    const { postMessage } = await chat();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = { status: 502, body: JSON.stringify({ error: "model_failed" }) };
    await postMessage(db, U, "log-1", "hi");
    const lines = err.mock.calls.map((c) => c.map(String).join(" "));
    const mine = lines.filter((l) => l.includes("log-1"));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toContain("model_failed");
    for (const l of lines) {
      expect(l).not.toContain("SECRETID");
      expect(l).not.toContain("SECRETVAL");
    }
  });
});
