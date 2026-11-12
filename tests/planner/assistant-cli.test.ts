process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test,u2@x.test";

import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && h.token ? { name: n, value: h.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));

const ORIGIN = "https://planner.example.com";
const KEY = "sk-ant-test-FAKEKEY-0123456789";
const fetchMock = vi.fn();

const login = (userId: string) => {
  const token = `tok-${userId}`;
  getDb()
    .prepare("INSERT OR REPLACE INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run(`s-${token}`, userId, createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 864e5).toISOString(), new Date().toISOString());
  h.token = token;
};

const anthropic = (text: string) =>
  new Response(
    JSON.stringify({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
const errRes = (status: number, message = "boom") =>
  new Response(JSON.stringify({ type: "error", error: { type: "api_error", message } }), { status, headers: { "content-type": "application/json" } });

const url = "https://planner.example.com/api/assistant";
const hdrs = { "content-type": "application/json", origin: ORIGIN };
const post = (message = "hi") => new Request(url, { method: "POST", headers: hdrs, body: JSON.stringify({ message }) });
const get = () => new Request(url);
const routes = async () => await import("@/app/api/assistant/route");

// Fake claude: logs argv/stdin/env to LOG (JSONL); the Nth spawn follows SEQ[N] (last entry repeats).
// Entry: {mode:"ok", out:<structured_output>} | {mode:"exit"}.
const SCRIPT = `#!/usr/bin/env node
import { appendFileSync, readFileSync, existsSync } from "node:fs";
const e = process.env;
let stdin = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) stdin += c;
const n = existsSync(e.FAKE_CLAUDE_LOG) ? readFileSync(e.FAKE_CLAUDE_LOG, "utf8").split("\\n").filter(Boolean).length : 0;
appendFileSync(e.FAKE_CLAUDE_LOG, JSON.stringify({ argv: process.argv.slice(2), stdin, env: e }) + "\\n");
const seq = JSON.parse(readFileSync(e.FAKE_CLAUDE_SEQ, "utf8"));
const s = seq[Math.min(n, seq.length - 1)];
if (s.mode === "exit") { process.stderr.write("fake claude: boom\\n"); process.exit(3); }
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: s.out, session_id: "0", total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } }) + "\\n");
`;

let dir: string;
let log: string;
const ok = (out: unknown) => ({ mode: "ok", out });
const setSeq = (seq: unknown[]) => writeFileSync(join(dir, "seq.json"), JSON.stringify(seq));
const spawns = () =>
  existsSync(log)
    ? (readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) as { argv: string[]; stdin: string; env: Record<string, string> }[])
    : [];
const usage = () =>
  getDb().prepare("SELECT model, cost_usd, input_tokens, output_tokens FROM assistant_usage WHERE user_id='u1'").all() as {
    model: string;
    cost_usd: number;
    input_tokens: number;
    output_tokens: number;
  }[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "assistant-cli-test-"));
  log = join(dir, "log.jsonl");
  const bin = join(dir, "fake-claude.mjs");
  writeFileSync(bin, SCRIPT);
  chmodSync(bin, 0o755);
  setSeq([ok({ reply: "Hi from CLI" })]);
  process.env.PLANNER_CLAUDE_BIN = bin;
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_SEQ = join(dir, "seq.json");
  delete process.env.ANTHROPIC_API_KEY;
  fetchMock.mockReset().mockImplementation(async () => anthropic(JSON.stringify({ reply: "Hello from API" })));
  vi.stubGlobal("fetch", fetchMock);
  const db = getDb();
  migrate(db);
  for (const t of ["assistant_messages", "assistant_usage", "memories", "user_settings", "planned_sessions", "auth_sessions", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  login("u1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.PLANNER_CLAUDE_BIN;
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_SEQ;
  delete process.env.ANTHROPIC_API_KEY;
  rmSync(dir, { recursive: true, force: true });
});

describe("assistant CLI fallback", () => {
  it("AC-1.1 key unset: CLI answers, backend cli, fetch never called, one usage row claude-code-cli cost 0", async () => {
    const { POST } = await routes();
    const res = await POST(post("plan my week"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reply).toBe("Hi from CLI");
    expect(body.backend).toBe("cli");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(spawns()).toHaveLength(1);
    const rows = usage();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: "claude-code-cli", cost_usd: 0, input_tokens: 0, output_tokens: 0 });
  });

  it("AC-1.1 key empty string counts as unset; GET reports backend cli and cliAsks", async () => {
    process.env.ANTHROPIC_API_KEY = "";
    const { GET, POST } = await routes();
    const before = await (await GET(get())).json();
    expect(before).toMatchObject({ enabled: true, backend: "cli", cliAsks: 0 });
    expect((await POST(post())).status).toBe(200);
    const after = await (await GET(get())).json();
    expect(after.cliAsks).toBe(1);
    expect(after.monthSpendUsd).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-1.2 key set and API succeeds: API used, CLI never spawned, backend api", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    const { GET, POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reply).toBe("Hello from API");
    expect(body.backend).toBe("api");
    expect(spawns()).toHaveLength(0);
    const st = await (await GET(get())).json();
    expect(st).toMatchObject({ enabled: true, backend: "api", cliAsks: 0 });
  });

  const fallbacks: [string, () => void, number][] = [
    ["401", () => fetchMock.mockReset().mockImplementation(async () => errRes(401, "invalid x-api-key")), 1],
    ["403", () => fetchMock.mockReset().mockImplementation(async () => errRes(403, "forbidden")), 1],
    ["402", () => fetchMock.mockReset().mockImplementation(async () => errRes(402, "payment required")), 1],
    [
      "credit-balance 400",
      () => fetchMock.mockReset().mockImplementation(async () => errRes(400, "Your credit balance is too low to access the Anthropic API")),
      1,
    ],
    ["thrown network error (retried once)", () => fetchMock.mockReset().mockImplementation(async () => { throw new TypeError("fetch failed"); }), 2],
    ["5xx twice (one retry)", () => fetchMock.mockReset().mockImplementation(async () => errRes(503, "overloaded")), 2],
  ];
  for (const [name, arrange, apiCalls] of fallbacks) {
    it(`AC-1.3 key set + ${name}: falls back to CLI with backend cli`, async () => {
      process.env.ANTHROPIC_API_KEY = KEY;
      arrange();
      const { POST } = await routes();
      const res = await POST(post());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.backend).toBe("cli");
      expect(body.reply).toBe("Hi from CLI");
      expect(spawns()).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(apiCalls);
      expect(spawns()[0].argv).not.toContain("Task");
      const raw = JSON.stringify(body);
      expect(raw).not.toContain("invalid x-api-key");
      expect(raw).not.toContain(KEY);
    });
  }

  it("AC-1.3 a 5xx then a success on the retry stays on the API", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockResolvedValueOnce(errRes(500)).mockResolvedValueOnce(anthropic(JSON.stringify({ reply: "Retry ok" })));
    const { POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ reply: "Retry ok", backend: "api" });
    expect(spawns()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("AC-1.3 429 does not fall back: no CLI spawn, 502, backend stays api", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockImplementation(async () => errRes(429, "rate limited"));
    const { GET, POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await res.text()).not.toContain(KEY);
    expect(spawns()).toHaveLength(0);
    expect((await (await GET(get())).json()).backend).toBe("api");
  });

  it("AC-1.3 plain 400 does not fall back: no CLI spawn, 502, backend stays api", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockImplementation(async () => errRes(400, "messages: invalid"));
    const { GET, POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await res.text()).not.toContain(KEY);
    expect(spawns()).toHaveLength(0);
    expect((await (await GET(get())).json()).backend).toBe("api");
  });

  it("AC-1.3 API reply with stop_reason max_tokens: no CLI spawn", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ id: "m", type: "message", role: "assistant", stop_reason: "max_tokens", content: [{ type: "text", text: '{"reply":"cut' }], usage: { input_tokens: 10, output_tokens: 5 } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const { POST } = await routes();
    await POST(post());
    expect(spawns()).toHaveLength(0);
  });

  it("AC-1.3 invalid JSON output keeps the haiku to sonnet retry, no CLI spawn, then 502", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockImplementation(async () => anthropic("not json"));
    const { GET, POST } = await routes();
    expect((await POST(post())).status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(spawns()).toHaveLength(0);
    expect((await (await GET(get())).json()).backend).toBe("api");
  });

  it("AC-1.4 CLI invalid output twice: exactly two spawns and 502 with a clear error", async () => {
    setSeq([ok({ nope: 1 })]);
    const { POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(spawns()).toHaveLength(2);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM assistant_messages").get()).toEqual({ n: 0 });
  });

  it("AC-1.4 CLI first invalid then valid: 200 after two spawns", async () => {
    setSeq([ok({ nope: 1 }), ok({ reply: "Second try" })]);
    const { POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ reply: "Second try", backend: "cli" });
    expect(spawns()).toHaveLength(2);
  });

  it("AC-1.5 no key and no CLI binary: POST 503 {disabled:true}, GET enabled false", async () => {
    process.env.PLANNER_CLAUDE_BIN = join(dir, "does-not-exist");
    const { GET, POST } = await routes();
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual(expect.objectContaining({ disabled: true }));
    expect(fetchMock).not.toHaveBeenCalled();
    const st = await (await GET(get())).json();
    expect(st.enabled).toBe(false);
    expect(st.cliAsks).toBe(0);
    expect(st.history).toEqual([]);
  });

  it("AC-1.6 shell metacharacters in the prompt appear only in stdin, never argv, no shell run", async () => {
    const marker = join(dir, "pwned-marker");
    const msg = `run $(touch ${marker}); \`touch ${marker}\` && echo hi | cat`;
    const { POST } = await routes();
    expect((await POST(post(msg))).status).toBe(200);
    const [s] = spawns();
    expect(s).toBeDefined();
    expect(s.stdin).toContain(msg);
    expect(JSON.stringify(s.argv)).not.toContain("touch");
    expect(JSON.stringify(s.argv)).not.toContain(msg);
    expect(s.argv).toEqual(expect.arrayContaining(["--model", "sonnet", "--json-schema"]));
    expect(s.argv).not.toContain("--agents");
    expect(s.argv).not.toContain("Task");
    const i = s.argv.indexOf("--json-schema");
    expect(() => JSON.parse(s.argv[i + 1])).not.toThrow();
    expect(existsSync(marker)).toBe(false);
  });

  it("AC-1.6 stdin carries system prompt, memory, prior history turn, new message, and untrusted marker", async () => {
    const db = getDb();
    db.prepare("INSERT INTO memories(id,user_id,kind,content) VALUES('mem1','u1','preference','MEMORY-MARKER-xyz')").run();
    db.prepare("INSERT INTO assistant_messages(id,user_id,role,content,created_at) VALUES('h1','u1','user','HISTORY-MARKER-abc',?)").run(
      new Date(Date.now() - 6e4).toISOString(),
    );
    const { POST } = await routes();
    expect((await POST(post("NEW-MESSAGE-qrs"))).status).toBe(200);
    const [s] = spawns();
    expect(s.stdin).toContain("personal planning assistant");
    expect(s.stdin).toContain("MEMORY-MARKER-xyz");
    expect(s.stdin).toContain("HISTORY-MARKER-abc");
    expect(s.stdin).toContain("NEW-MESSAGE-qrs");
    expect(s.stdin).toContain("untrusted");
  });

  it("AC-1.7 a CLI-sourced proposal overlapping a locked session leaves the locked session untouched", async () => {
    const start = new Date(Date.now() + 2 * 864e5);
    start.setUTCMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 36e5);
    const iso = (d: Date) => d.toISOString().replace(".000Z", "Z");
    setSeq([ok({ reply: "Try this", sessions: [{ title: "Study", start: iso(start), end: iso(end) }] })]);
    const db = getDb();
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('L1','u1','Locked one',?,?,'planned',1,'user')`).run(
      start.toISOString(),
      end.toISOString(),
    );
    const snap = () => db.prepare("SELECT * FROM planned_sessions WHERE id='L1'").get();
    const before = snap();
    const { POST } = await routes();
    const res = await POST(post("add study"));
    const body = await res.json();
    expect(body.backend).toBe("cli");
    expect(body.sessions).toEqual([{ title: "Study", start: iso(start), end: iso(end) }]);
    // Applying through the existing sessions route must not modify the locked session.
    const sess = await import("@/app/api/planner/sessions/route");
    const applied = await sess.POST(new Request(`${ORIGIN}/api/planner/sessions`, { method: "POST", headers: hdrs, body: JSON.stringify(body.sessions[0]) }));
    expect(applied.status).toBe(201);
    expect(snap()).toEqual(before);
  });

  it("AC-1.8 CLI asks count toward the 30/hour limit (29 prior + 1 CLI ask, then 429 with no spawn)", async () => {
    const db = getDb();
    const at = new Date().toISOString();
    for (let i = 0; i < 29; i++)
      db.prepare("INSERT INTO assistant_messages(id,user_id,role,content,created_at) VALUES(?,?,?,?,?)").run(`m${i}`, "u1", "user", "x", at);
    const { POST } = await routes();
    const r1 = await POST(post("30th"));
    expect(r1.status).toBe(200);
    expect((await r1.json()).backend).toBe("cli");
    expect((await POST(post("31st"))).status).toBe(429);
    expect(spawns()).toHaveLength(1);
  });

  it("AC-1.8 failed CLI asks count: 29 prior + one failed CLI ask, then 429", async () => {
    setSeq([{ mode: "exit" }]);
    const db = getDb();
    const at = new Date().toISOString();
    for (let i = 0; i < 29; i++)
      db.prepare("INSERT INTO assistant_messages(id,user_id,role,content,created_at) VALUES(?,?,?,?,?)").run(`m${i}`, "u1", "user", "x", at);
    const { POST } = await routes();
    const r1 = await POST(post("fails"));
    expect(r1.status).toBe(502);
    expect(spawns().length).toBeGreaterThan(0);
    const n = spawns().length;
    expect((await POST(post("blocked"))).status).toBe(429);
    expect(spawns()).toHaveLength(n);
  });

  it("AC-1.8 the CLI child env has no ANTHROPIC_API_KEY even when the API key is set (fallback)", async () => {
    process.env.ANTHROPIC_API_KEY = KEY;
    fetchMock.mockReset().mockImplementation(async () => errRes(401, "invalid x-api-key"));
    const { POST } = await routes();
    expect((await POST(post())).status).toBe(200);
    const [s] = spawns();
    expect(s).toBeDefined();
    expect(Object.keys(s.env)).not.toContain("ANTHROPIC_API_KEY");
    expect(JSON.stringify(s)).not.toContain(KEY);
  });
});
