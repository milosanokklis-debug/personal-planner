import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsset-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const ORIGIN = "https://planner.example.com";
const ENV = {
  OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret",
  CONCIERGE_URL: "https://concierge.test", LOCAL_USER_EMAIL: "u1@x.test",
};
const HUB_SETTINGS = {
  timezone: "America/New_York", summary_time: "07:30", checkin_time: "21:00", quiet_hours: { start: "22:00", end: "07:00" },
  warn_due_within_hours: 24, intake_stale_hours: 12, heartbeat_stale_min: 5, replan_url: null, email_to: null,
};
let hubPuts: Record<string, unknown>[] = [];
let hubExtra: Record<string, unknown> = {};
let hubCalls = 0;
let delivered: Record<string, unknown>[] = [];

const req = (method: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/settings`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  for (const t of ["ops_state", "ops_chat_messages", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  hubPuts = [];
  hubExtra = {};
  hubCalls = 0;
  delivered = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.host === "concierge.test") {
      const body = JSON.parse(String(init?.body));
      delivered.push(body);
      return ok({ reply: "ok" });
    }
    if (url.host === "hub.test" && url.pathname === "/v1/settings") {
      hubCalls++;
      if ((init?.method ?? "GET").toUpperCase() === "PUT") {
        const body = JSON.parse(String(init?.body));
        hubPuts.push(body);
        return ok({ ...HUB_SETTINGS, ...body });
      }
      return ok({ ...HUB_SETTINGS, ...hubExtra });
    }
    return ok({ error: "not_found", detail: "" }, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("settings", () => {
  it("AC-9.1 GET returns the hub settings and the local speech engine", async () => {
    const { GET } = await import("@/app/api/ops/settings/route");
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hub: HUB_SETTINGS, speech_engine: null });
    h.user = null;
    expect((await GET(req("GET"))).status).toBe(401);
  });

  it("AC-9.2 PUT sends only the editable hub fields and saves the speech engine locally", async () => {
    const { GET, PUT } = await import("@/app/api/ops/settings/route");
    const res = await PUT(req("PUT", {
      summary_time: "06:45", checkin_time: "20:30", quiet_hours: { start: "23:00", end: "06:30" },
      warn_due_within_hours: 36, intake_stale_hours: 6, heartbeat_stale_min: 10,
      timezone: "Europe/Paris", email_to: "x@y.test", replan_url: "https://evil.test", speech_engine: "kokoro",
    }));
    expect(res.status).toBe(200);
    expect(hubPuts).toEqual([{
      summary_time: "06:45", checkin_time: "20:30", quiet_hours: { start: "23:00", end: "06:30" },
      warn_due_within_hours: 36, intake_stale_hours: 6, heartbeat_stale_min: 10,
    }]);
    expect(await res.json()).toMatchObject({ hub: { summary_time: "06:45", heartbeat_stale_min: 10 }, speech_engine: "kokoro" });
    expect((await (await GET(req("GET"))).json()).speech_engine).toBe("kokoro");
  });

  it("AC-9.2 a speech-engine-only change makes no hub call, and chat messages then carry the engine", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    expect((await PUT(req("PUT", { speech_engine: "hosted" }))).status).toBe(200);
    expect(hubPuts).toEqual([]);
    const { POST } = await import("@/app/api/ops/chat/route");
    const chat = new Request(`${ORIGIN}/api/ops/chat`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ id: "m-1", text: "hi" }) });
    expect((await POST(chat)).status).toBe(200);
    expect(delivered[0]).toMatchObject({ message_id: "m-1", speech_engine: "hosted" });
    expect((await PUT(req("PUT", { speech_engine: null }))).status).toBe(200);
    const { getState } = await import("@/lib/ops/owner");
    expect(getState(db, U, "speech_engine")).toBeNull();
  });

  it("AC-9.3 bad times, out-of-range thresholds and unknown engines are 400 naming the field, with no hub call", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    const cases: [Record<string, unknown>, string][] = [
      [{ summary_time: "7:30" }, "summary_time"],
      [{ checkin_time: "24:00" }, "checkin_time"],
      [{ quiet_hours: { start: "22:00" } }, "quiet_hours"],
      [{ quiet_hours: { start: "22:00", end: "07:60" } }, "quiet_hours"],
      [{ warn_due_within_hours: 0 }, "warn_due_within_hours"],
      [{ warn_due_within_hours: 1.5 }, "warn_due_within_hours"],
      [{ intake_stale_hours: 1000 }, "intake_stale_hours"],
      [{ heartbeat_stale_min: "5" }, "heartbeat_stale_min"],
      [{ speech_engine: "siri" }, "speech_engine"],
      [{ device_answer_personal: "yes" }, "device_answer_personal"],
      [{ device_self_approve: 1 }, "device_self_approve"],
      [{ device_self_approve: null }, "device_self_approve"],
    ];
    for (const [body, field] of cases) {
      const res = await PUT(req("PUT", body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid", field });
    }
    expect(hubCalls).toBe(0);
    expect((await PUT(req("PUT", { summary_time: "07:00" }, "https://evil.test"))).status).toBe(403);
  });

  it("GET passes the hub's PC permission settings through when the hub has them", async () => {
    hubExtra = { device_answer_personal: true, device_self_approve: false };
    const { GET } = await import("@/app/api/ops/settings/route");
    expect((await (await GET(req("GET"))).json()).hub).toMatchObject({ device_answer_personal: true, device_self_approve: false });
  });

  it("PC permission switches pass through to the hub PUT as booleans", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    const res = await PUT(req("PUT", { device_answer_personal: true, device_self_approve: false }));
    expect(res.status).toBe(200);
    expect(hubPuts).toEqual([{ device_answer_personal: true, device_self_approve: false }]);
  });
  it("step 1: both lane project usage caps pass through to the hub PUT", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    const res = await PUT(req("PUT", { project_usage_cap_pct: 40, project_usage_cap_pct_work: 60 }));
    expect(res.status).toBe(200);
    expect(hubPuts).toEqual([{ project_usage_cap_pct: 40, project_usage_cap_pct_work: 60 }]);
    expect(await PUT(req("PUT", { project_usage_cap_pct: 0, project_usage_cap_pct_work: 100 })).then((r) => r.status)).toBe(200);
  });

  it("the hub lane's project usage cap passes through, and a bad one is 400", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    expect((await PUT(req("PUT", { project_usage_cap_pct_hub: 30 }))).status).toBe(200);
    expect(hubPuts).toEqual([{ project_usage_cap_pct_hub: 30 }]);
    const bad = await PUT(req("PUT", { project_usage_cap_pct_hub: 101 }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "invalid", field: "project_usage_cap_pct_hub" });
  });

  it("step 1: a cap outside 0-100 or not whole is 400 naming the field, with no hub call", async () => {
    const { PUT } = await import("@/app/api/ops/settings/route");
    const cases: [Record<string, unknown>, string][] = [
      [{ project_usage_cap_pct: 101 }, "project_usage_cap_pct"],
      [{ project_usage_cap_pct: -1 }, "project_usage_cap_pct"],
      [{ project_usage_cap_pct: 12.5 }, "project_usage_cap_pct"],
      [{ project_usage_cap_pct_work: 101 }, "project_usage_cap_pct_work"],
      [{ project_usage_cap_pct_work: -1 }, "project_usage_cap_pct_work"],
      [{ project_usage_cap_pct_work: 12.5 }, "project_usage_cap_pct_work"],
      [{ project_usage_cap_pct_work: "60" }, "project_usage_cap_pct_work"],
    ];
    for (const [body, field] of cases) {
      const res = await PUT(req("PUT", body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid", field });
    }
    expect(hubCalls).toBe(0);
  });
});
