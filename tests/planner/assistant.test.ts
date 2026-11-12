process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test,u2@x.test";

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { createMemory } from "@/lib/memory";

// Real session/auth code runs; only the cookie jar is faked.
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

const login = (userId: string, verified = true) => {
  const token = `tok-${userId}-${verified}`;
  getDb()
    .prepare("INSERT OR REPLACE INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run(
      `s-${token}`,
      userId,
      createHash("sha256").update(token).digest("hex"),
      new Date(Date.now() + 864e5).toISOString(),
      verified ? new Date().toISOString() : null,
    );
  h.token = token;
};

const anthropic = (text: string) =>
  new Response(
    JSON.stringify({
      id: "msg_1",
      type: "message",
      role: "assistant",
      content: [{ type: "text", text }],
      usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500, cache_creation_input_tokens: 300 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
const okReply = (reply = "Hello there") => anthropic(JSON.stringify({ reply }));

const url = "https://planner.example.com/api/assistant";
const hdrs = (origin: string | null) => ({ "content-type": "application/json", ...(origin ? { origin } : {}) });
const post = (message = "hi", origin: string | null = ORIGIN) =>
  new Request(url, { method: "POST", headers: hdrs(origin), body: JSON.stringify({ message }) });
const put = (model: string, origin: string | null = ORIGIN) =>
  new Request(`${url}/model`, { method: "PUT", headers: hdrs(origin), body: JSON.stringify({ model }) });
const get = () => new Request(url);

// Assumed routes: src/app/api/assistant/route.ts (GET, POST), src/app/api/assistant/model/route.ts (PUT).
const routes = async () => ({
  ...(await import("@/app/api/assistant/route")),
  PUT: (await import("@/app/api/assistant/model/route")).PUT,
});

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = KEY;
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  fetchMock.mockReset().mockImplementation(async () => okReply());
  vi.stubGlobal("fetch", fetchMock);
  const db = getDb();
  migrate(db);
  for (const t of ["assistant_messages", "assistant_usage", "memories", "user_settings", "auth_sessions", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  login("u1");
});
afterEach(() => {
  delete process.env.PLANNER_CLAUDE_BIN;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("assistant backend", () => {
  it("AC-6.1 key unset: GET says disabled, POST returns 503 {disabled:true}, fetch is not called", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { GET, POST } = await routes();
    const st = await GET(get());
    expect(st.status).toBe(200);
    expect((await st.json()).enabled).toBe(false);
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual(expect.objectContaining({ disabled: true }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-6.1 key set: GET returns enabled, default haiku, zero spend and empty history", async () => {
    const { GET } = await routes();
    const body = await (await GET(get())).json();
    expect(body).toMatchObject({ enabled: true, model: "haiku", monthSpendUsd: 0, history: [] });
  });

  it("AC-6.2 invalid JSON from haiku retries once with claude-sonnet-5-5 and returns the valid reply", async () => {
    fetchMock.mockReset().mockResolvedValueOnce(anthropic("this is not json")).mockResolvedValueOnce(okReply("Sonnet says hi"));
    const { POST } = await routes();
    const res = await POST(post("plan my week"));
    expect(res.status).toBe(200);
    expect((await res.json()).reply).toBe("Sonnet says hi");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const models = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model);
    expect(models).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    const rows = getDb()
      .prepare("SELECT model, cost_usd, input_tokens FROM assistant_usage WHERE user_id='u1' ORDER BY rowid")
      .all() as { model: string; cost_usd: number; input_tokens: number }[];
    expect(rows.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    for (const r of rows) {
      expect(r.cost_usd).toBeGreaterThan(0);
      expect(r.input_tokens).toBe(1000);
    }
  });

  it("AC-6.2 sonnet choice uses sonnet first; reply, spend and history are returned by GET", async () => {
    const { GET, POST, PUT } = await routes();
    expect((await PUT(put("sonnet"))).status).toBe(200);
    await POST(post("hello"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("claude-sonnet-5-5");
    const body = await (await GET(get())).json();
    expect(body.model).toBe("sonnet");
    expect(body.monthSpendUsd).toBeGreaterThan(0);
    expect(body.history.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
      ["user", "hello"],
      ["assistant", "Hello there"],
    ]);
  });

  it("AC-6.3 request sets cache_control on the system/memories block; key only in x-api-key, never in bodies or logs", async () => {
    createMemory(getDb(), "u1", { kind: "preference", content: "Prefers mornings for deep work" });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const { GET, POST, PUT } = await routes();
    const responses = [await POST(post("hi")), await GET(get()), await PUT(put("haiku"))];
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [reqUrl, init] = fetchMock.mock.calls[0];
    expect(String(reqUrl)).toBe("https://api.anthropic.com/v1/messages");
    expect(new Headers(init.headers).get("x-api-key")).toBe(KEY);
    const sent = JSON.parse(init.body);
    expect(Array.isArray(sent.system)).toBe(true);
    expect(sent.system.some((b: { cache_control?: { type: string } }) => b.cache_control?.type === "ephemeral")).toBe(true);
    expect(JSON.stringify(sent.system)).toContain("Prefers mornings for deep work");
    expect(init.body).not.toContain(KEY);
    for (const r of responses) expect(await r.text()).not.toContain(KEY);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(KEY);
  });

  it("AC-6.3 upstream failure does not leak the key in the response or logs", async () => {
    fetchMock.mockReset().mockResolvedValue(new Response(`bad key ${KEY}`, { status: 401 }));
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { POST } = await routes();
    const res = await POST(post("hi"));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).not.toContain(KEY);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(KEY);
  });

  it("AC-6.4 the 31st POST within an hour returns 429 and does not call fetch", async () => {
    const { POST } = await routes();
    for (let i = 0; i < 30; i++) expect((await POST(post(`m${i}`))).status).toBe(200);
    fetchMock.mockClear();
    expect((await POST(post("one too many"))).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-6.4 history is capped at 50 messages and a message over 4000 chars is rejected", async () => {
    const ins = getDb().prepare("INSERT INTO assistant_messages(id,user_id,role,content,created_at) VALUES(?,?,?,?,?)");
    for (let i = 0; i < 60; i++)
      ins.run(`m${i}`, "u1", i % 2 ? "assistant" : "user", `c${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString());
    const { GET, POST } = await routes();
    const body = await (await GET(get())).json();
    expect(body.history).toHaveLength(50);
    expect(body.history.at(-1).content).toBe("c59");
    expect((await POST(post("x".repeat(4001)))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-6.4 another user has separate history, spend and rate limit", async () => {
    const { GET, POST } = await routes();
    for (let i = 0; i < 30; i++) await POST(post(`m${i}`));
    expect((await POST(post("over"))).status).toBe(429);
    login("u2");
    const empty = await (await GET(get())).json();
    expect(empty.history).toEqual([]);
    expect(empty.monthSpendUsd).toBe(0);
    expect((await POST(post("mine"))).status).toBe(200);
    const mine = await (await GET(get())).json();
    expect(mine.history.map((m: { content: string }) => m.content)).toEqual(["mine", "Hello there"]);
    login("u1");
    const theirs = await (await GET(get())).json();
    expect(theirs.history).toHaveLength(50);
    expect(theirs.monthSpendUsd).toBeGreaterThan(mine.monthSpendUsd);
  });

  it("AC-6.4 PUT model stores per-user pref in prefs.planner.assistantModel and rejects other values", async () => {
    const { GET, PUT } = await routes();
    expect((await PUT(put("sonnet"))).status).toBe(200);
    const row = getDb().prepare("SELECT prefs FROM user_settings WHERE user_id='u1'").get() as { prefs: string };
    expect(JSON.parse(row.prefs).planner.assistantModel).toBe("sonnet");
    expect((await PUT(put("opus"))).status).toBe(400);
    login("u2");
    expect((await (await GET(get())).json()).model).toBe("haiku");
  });

  it("AC-6.4 no session returns 401 on GET, POST and PUT", async () => {
    h.token = undefined;
    const { GET, POST, PUT } = await routes();
    expect((await GET(get())).status).toBe(401);
    expect((await POST(post())).status).toBe(401);
    expect((await PUT(put("haiku"))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-6.4 pre-2FA session returns 401 on GET, POST and PUT", async () => {
    login("u1", false);
    const { GET, POST, PUT } = await routes();
    expect((await GET(get())).status).toBe(401);
    expect((await POST(post())).status).toBe(401);
    expect((await PUT(put("haiku"))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["foreign", "https://evil.example.com"],
    ["lookalike", "https://planner.example.com.evil.com"],
    ["missing", null],
  ])("AC-6.4 %s Origin returns 403 on POST and PUT, checked before auth", async (_n, origin) => {
    const { POST, PUT } = await routes();
    expect((await POST(post("hi", origin))).status).toBe(403);
    expect((await PUT(put("haiku", origin))).status).toBe(403);
    h.token = undefined; // bad Origin wins over missing session
    expect((await POST(post("hi", origin))).status).toBe(403);
    expect((await PUT(put("haiku", origin))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const usageRows = () =>
    getDb()
      .prepare("SELECT model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd FROM assistant_usage WHERE user_id='u1' ORDER BY rowid")
      .all() as Record<string, number | string>[];
  const withUsage = (text: string, usage: object) =>
    new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text }], usage }), { status: 200 });
  const longTitle = "t".repeat(121);

  it.each([
    ["no reply field", JSON.stringify({ foo: 1 })],
    ["empty reply", JSON.stringify({ reply: "" })],
    ["reply over 4000", JSON.stringify({ reply: "r".repeat(4001) })],
    ["bad ISO session", JSON.stringify({ reply: "ok", sessions: [{ title: "a", start: "not-a-date", end: "also-bad" }] })],
    ["session title over 120", JSON.stringify({ reply: "ok", sessions: [{ title: longTitle, start: "2026-01-01T09:00:00Z", end: "2026-01-01T10:00:00Z" }] })],
  ])("AC-6.2 valid JSON of wrong shape (%s) from haiku triggers one sonnet retry", async (_n, bad) => {
    fetchMock.mockReset().mockResolvedValueOnce(anthropic(bad)).mockResolvedValueOnce(okReply("fixed"));
    const { POST } = await routes();
    const res = await POST(post("x"));
    expect(res.status).toBe(200);
    expect((await res.json()).reply).toBe("fixed");
    expect(fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
  });

  it("AC-6.2 sonnet also invalid after haiku: exactly 2 fetch calls, 502, no third call", async () => {
    fetchMock.mockReset().mockImplementation(async () => anthropic("nope"));
    const { POST } = await routes();
    const res = await POST(post("x"));
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("AC-6.2 sonnet-preferred user with invalid output: 1 call, 502, no retry", async () => {
    const { POST, PUT } = await routes();
    await PUT(put("sonnet"));
    fetchMock.mockReset().mockImplementation(async () => anthropic("nope"));
    const res = await POST(post("x"));
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("claude-sonnet-5-5");
  });

  it("AC-6.2 usage rows store input/output/cache read/cache write token counts", async () => {
    const { POST } = await routes();
    await POST(post("x"));
    const [r] = usageRows();
    expect(r).toMatchObject({ input_tokens: 1000, output_tokens: 200, cache_read_tokens: 500, cache_write_tokens: 300 });
  });

  it("AC-6.2 cost: sonnet > haiku for identical usage; grows with output, cache read and cache write tokens", async () => {
    const { POST, PUT } = await routes();
    const costOf = async (model: "haiku" | "sonnet", usage: object) => {
      getDb().prepare("DELETE FROM assistant_usage").run();
      getDb().prepare("DELETE FROM assistant_messages").run();
      await PUT(put(model));
      fetchMock.mockReset().mockImplementation(async () => withUsage(JSON.stringify({ reply: "hi" }), usage));
      expect((await POST(post("x"))).status).toBe(200);
      return usageRows()[0].cost_usd as number;
    };
    const base = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 100 };
    const haiku = await costOf("haiku", base);
    const sonnet = await costOf("sonnet", base);
    expect(haiku).toBeGreaterThan(0);
    expect(sonnet).toBeGreaterThan(haiku);
    expect(await costOf("haiku", { ...base, output_tokens: 5000 })).toBeGreaterThan(haiku);
    expect(await costOf("haiku", { ...base, cache_read_input_tokens: 50000 })).toBeGreaterThan(haiku);
    expect(await costOf("haiku", { ...base, cache_creation_input_tokens: 50000 })).toBeGreaterThan(haiku);
  });

  it("AC-6.3 key appears only in x-api-key: not in URL, other headers or body; system cache block holds memory text", async () => {
    createMemory(getDb(), "u1", { kind: "preference", content: "Likes quiet evenings" });
    const { POST } = await routes();
    await POST(post("hi"));
    const [reqUrl, init] = fetchMock.mock.calls[0];
    expect(String(reqUrl)).not.toContain(KEY);
    expect(String(init.body)).not.toContain(KEY);
    for (const [k, v] of new Headers(init.headers).entries()) if (k.toLowerCase() !== "x-api-key") expect(v).not.toContain(KEY);
    const cached = JSON.parse(init.body).system.filter((b: { cache_control?: unknown }) => b.cache_control);
    expect(cached.length).toBeGreaterThan(0);
    expect(cached.map((b: { text: string }) => b.text).join("\n")).toContain("Likes quiet evenings");
  });

  describe("rate window", () => {
    afterEach(() => vi.useRealTimers());

    it("AC-6.4 requests older than 1h stop counting: 31st POST after 61 minutes is allowed", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-01T10:00:00Z"));
      login("u1");
      const { POST } = await routes();
      for (let i = 0; i < 30; i++) expect((await POST(post(`m${i}`))).status).toBe(200);
      expect((await POST(post("blocked"))).status).toBe(429);
      vi.setSystemTime(new Date("2026-06-01T11:01:00Z"));
      expect((await POST(post("later"))).status).toBe(200);
    });

    it("AC-6.4 a sonnet retry inside one POST counts as one request", async () => {
      fetchMock.mockReset().mockImplementation(async () =>
        fetchMock.mock.calls.length % 2 === 1 ? anthropic("bad") : okReply("ok"),
      );
      const { POST } = await routes();
      for (let i = 0; i < 30; i++) expect((await POST(post(`m${i}`))).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(60);
      fetchMock.mockClear();
      expect((await POST(post("31st"))).status).toBe(429);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  const truncated = () =>
    new Response(
      JSON.stringify({
        id: "m",
        type: "message",
        role: "assistant",
        stop_reason: "max_tokens",
        content: [{ type: "text", text: '{"reply":"cut off' }],
        usage: { input_tokens: 1000, output_tokens: 4096, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      }),
      { status: 200 },
    );
  const setPrefs = (raw: string) => {
    getDb().prepare("DELETE FROM user_settings").run();
    getDb().prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES(?,?,?)").run("us1", "u1", raw);
  };
  const storedPrefs = () => (getDb().prepare("SELECT prefs FROM user_settings WHERE user_id='u1'").get() as { prefs: string }).prefs;

  it("AC-6.2 max_tokens reply from haiku writes a usage row then retries on sonnet", async () => {
    fetchMock.mockReset().mockResolvedValueOnce(truncated()).mockResolvedValueOnce(okReply("full"));
    const { POST } = await routes();
    const res = await POST(post("x"));
    expect(res.status).toBe(200);
    expect((await res.json()).reply).toBe("full");
    expect(fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(usageRows().map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(usageRows()[0].output_tokens).toBe(4096);
  });

  it("AC-6.2 max_tokens reply from sonnet writes a usage row and returns 502 with no retry", async () => {
    const { POST, PUT } = await routes();
    await PUT(put("sonnet"));
    fetchMock.mockReset().mockImplementation(async () => truncated());
    const res = await POST(post("x"));
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(usageRows()).toHaveLength(1);
  });

  describe.each([
    ["fetch error", () => Promise.reject(new Error("network down"))],
    ["non-2xx", async () => new Response("no", { status: 500 })],
  ])("failed requests (%s)", (_n, failImpl) => {
    it("AC-6.4 count toward the 30/hour limit", async () => {
      fetchMock.mockReset().mockImplementation(failImpl as () => Promise<Response>);
      const { POST } = await routes();
      for (let i = 0; i < 30; i++) expect((await POST(post(`m${i}`))).status).toBe(502);
      fetchMock.mockClear();
      expect((await POST(post("31st"))).status).toBe(429);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("AC-6.4 recording a failure keeps other prefs keys and other planner keys intact", async () => {
      setPrefs(JSON.stringify({ theme: "dark", planner: { assistantModel: "sonnet", other: [1, 2] } }));
      fetchMock.mockReset().mockImplementation(failImpl as () => Promise<Response>);
      const { POST } = await routes();
      expect((await POST(post("x"))).status).toBe(502);
      const p = JSON.parse(storedPrefs());
      expect(p.theme).toBe("dark");
      expect(p.planner.assistantModel).toBe("sonnet");
      expect(p.planner.other).toEqual([1, 2]);
      expect(p.planner.assistantFailures).toHaveLength(1);
    });
  });

  it.each([
    ["garbage", "not json {{"],
    ["JSON string", JSON.stringify("hello")],
    ["JSON array", JSON.stringify([1, 2])],
  ])("AC-6.4 corrupt stored prefs (%s): model PUT returns 500 prefs-corrupt and prefs stay byte-identical", async (_n, raw) => {
    setPrefs(raw);
    const { PUT } = await routes();
    const res = await PUT(put("sonnet"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "prefs-corrupt" });
    expect(storedPrefs()).toBe(raw);
  });

  it.each([
    ["garbage", "not json {{"],
    ["JSON array", JSON.stringify([1, 2])],
  ])("AC-6.4 corrupt stored prefs (%s): failure recording leaves prefs untouched", async (_n, raw) => {
    setPrefs(raw);
    fetchMock.mockReset().mockRejectedValue(new Error("down"));
    const { POST } = await routes();
    expect((await POST(post("x"))).status).toBe(502);
    expect(storedPrefs()).toBe(raw);
  });

  it("AC-6.4 failure recording that throws any error still returns the original 502", async () => {
    const db = getDb();
    db.exec(`CREATE TRIGGER fail_us_ins BEFORE INSERT ON user_settings BEGIN SELECT RAISE(ABORT,'boom'); END;
             CREATE TRIGGER fail_us_upd BEFORE UPDATE ON user_settings BEGIN SELECT RAISE(ABORT,'boom'); END;`);
    try {
      fetchMock.mockReset().mockRejectedValue(new Error("down"));
      const { POST } = await routes();
      expect((await POST(post("x"))).status).toBe(502);
    } finally {
      db.exec("DROP TRIGGER fail_us_ins; DROP TRIGGER fail_us_upd;");
    }
  });

  it.each([401, 500])("AC-6.3 upstream %i returns fixed 502 with generic body and writes no usage row", async (status) => {
    fetchMock.mockReset().mockImplementation(async () => new Response(`boom ${KEY} secret-detail`, { status }));
    const { POST } = await routes();
    const res = await POST(post("hi"));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("secret-detail");
    expect(usageRows()).toEqual([]);
  });
});
