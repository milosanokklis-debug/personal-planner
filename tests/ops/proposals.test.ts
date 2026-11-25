import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsprop-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const A = "acct1";
const CAL = "planner-cal@group.calendar.google.com";
const ORIGIN = "https://planner.example.com";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const NOW = "2026-11-23T14:00:00.000Z";

type Proposal = { id: string; kind: string; title: string; detail: Record<string, unknown>; state: string; created_at: string; created_by: string; decided_at: string | null; decided_by: string | null };
let proposals: Proposal[] = [];
let calls: { method: string; url: URL; body: Record<string, unknown> | undefined }[] = [];
let gEvents: Record<string, unknown>[] = [];

const prop = (id: string, kind: string, detail: Record<string, unknown>, state = "pending"): Proposal =>
  ({ id, kind, title: `Proposal ${id}`, detail, state, created_at: NOW, created_by: "device:pc1", decided_at: null, decided_by: null });
const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const googleCreates = () => calls.filter((c) => c.url.host === "www.googleapis.com" && c.method === "POST");
const decideCalls = () => calls.filter((c) => c.url.host === "hub.test" && c.url.pathname.endsWith("/decide"));

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); // the proposal date bounds are relative to now
  vi.setSystemTime(new Date(NOW));
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, HUB, { LOCAL_USER_EMAIL: "u1@x.test" });
  const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  for (const t of ["ops_applied_proposals", "linked_accounts", "user_settings", "users"]) if (have.has(t)) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES('s1',?,'America/New_York','{}')").run(U);
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta,status) VALUES(?,?,?,?,?,?,?,?,?,'active')",
  ).run(A, U, "google", "sub-acct1", "host@example.com", encrypt("tok"), encrypt("r"), new Date(Date.now() + 3_600_000).toISOString(), JSON.stringify({ plannerCalendarId: CAL }));
  proposals = [];
  gEvents = [];
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.host === "hub.test") {
      if (url.pathname === "/v1/proposals" && method === "GET") {
        const st = url.searchParams.get("state");
        return ok(proposals.filter((p) => !st || p.state === st));
      }
      const m = url.pathname.match(/^\/v1\/proposals\/([^/]+)\/decide$/);
      if (m) {
        const p = proposals.find((x) => x.id === m[1]);
        if (!p) return ok({ error: "not_found", detail: "" }, 404);
        if (p.state !== "pending") return ok({ error: "already_decided", detail: "" }, 409);
        p.state = body.decision === "approve" ? "approved" : "rejected";
        return ok(p);
      }
      return ok({ error: "not_found", detail: "" }, 404);
    }
    const path = decodeURIComponent(url.pathname);
    if (path === `/calendar/v3/calendars/${CAL}/events`) {
      if (method === "POST") {
        const ev = { ...body, id: `gev-${gEvents.length + 1}` };
        gEvents.push(ev);
        return ok(ev);
      }
      if (method === "GET") {
        const want = url.searchParams.get("privateExtendedProperty");
        return ok({ items: gEvents.filter((e) => !want || Object.entries((e.extendedProperties as { private?: Record<string, string> })?.private ?? {}).some(([k, v]) => `${k}=${v}` === want)) });
      }
    }
    return ok({}, 404);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of [...Object.keys(HUB), "LOCAL_USER_EMAIL"]) delete process.env[k];
});

const invite = { start_at: "2026-11-25T20:00:00.000Z", end_at: "2026-11-25T21:00:00.000Z", title: "Study group", location: "Library" };

describe("approvals", () => {
  it("AC-6.1 lists pending proposals with title, kind and the parsed time", async () => {
    proposals = [prop("p1", "add", invite), prop("p2", "other", { note: "x" }), prop("p3", "add", invite, "approved")];
    const { GET } = await import("@/app/api/ops/proposals/route");
    const res = await GET(req("GET", "/api/ops/proposals"));
    expect(res.status).toBe(200);
    const b = (await res.json()) as { proposals: Record<string, unknown>[] };
    expect(b.proposals.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(b.proposals[0]).toMatchObject({ id: "p1", kind: "add", title: "Proposal p1", start_at: invite.start_at, end_at: invite.end_at, applicable: true });
    expect(b.proposals[1]).toMatchObject({ id: "p2", kind: "other", start_at: null, end_at: null, applicable: false });
    h.user = null;
    expect((await GET(req("GET", "/api/ops/proposals"))).status).toBe(401);
  });

  it("AC-6.2 approving an invite proposal decides it in the hub and puts one event on the Planner calendar", async () => {
    proposals = [prop("p1", "add", invite)];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    const res = await POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "approve" }), ctx("p1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "approved", applied: "created" });
    expect(decideCalls().map((c) => c.body)).toEqual([{ decision: "approve" }]);
    expect(googleCreates()).toHaveLength(1);
    expect(googleCreates()[0].body).toMatchObject({
      summary: "Proposal p1", location: "Library", // the title the approver saw, not detail.title
      start: { dateTime: invite.start_at }, end: { dateTime: invite.end_at },
      extendedProperties: { private: { opsProposalId: "p1" } },
    });
    // the sweep and a second approve add nothing more
    const { sweepApprovedProposals } = await import("@/lib/ops/proposals");
    await sweepApprovedProposals(db);
    const again = await POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "approve" }), ctx("p1"));
    expect(again.status).toBe(409);
    expect(googleCreates()).toHaveLength(1);
  });

  it("AC-6.3 a proposal approved elsewhere (a phone link) is applied once by the sweep", async () => {
    proposals = [prop("p9", "add", invite, "approved"), prop("p8", "add", invite, "rejected")];
    const { sweepApprovedProposals } = await import("@/lib/ops/proposals");
    await sweepApprovedProposals(db);
    await sweepApprovedProposals(db);
    expect(googleCreates()).toHaveLength(1);
    expect(googleCreates()[0].body).toMatchObject({ extendedProperties: { private: { opsProposalId: "p9" } } });
  });

  it("AC-6.3 an event already on Google for the proposal (local row lost) is not created again", async () => {
    proposals = [prop("p9", "add", invite, "approved")];
    gEvents = [{ id: "gev-old", summary: "Study group", extendedProperties: { private: { opsProposalId: "p9" } } }];
    const { sweepApprovedProposals } = await import("@/lib/ops/proposals");
    await sweepApprovedProposals(db);
    expect(googleCreates()).toHaveLength(0);
  });

  it("AC-6.4 decline is a reject in the hub and writes nothing to the calendar; already decided is 409", async () => {
    proposals = [prop("p1", "add", invite), prop("p2", "add", invite, "approved")];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    const res = await POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "reject" }), ctx("p1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "rejected", applied: "none" });
    expect(decideCalls().map((c) => c.body)).toEqual([{ decision: "reject" }]);
    expect(googleCreates()).toHaveLength(0);
    const dup = await POST(req("POST", "/api/ops/proposals/p2/decide", { decision: "reject" }), ctx("p2"));
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "already_decided" });
    expect((await POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "maybe" }), ctx("p1"))).status).toBe(400);
    expect((await POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "reject" }, "https://evil.test"), ctx("p1"))).status).toBe(403);
  });

  it("AC-6.5 a proposal without usable times is approved in the hub, and the site says to apply it by hand", async () => {
    proposals = [prop("p5", "add", { start_at: "soon", end_at: "later" }), prop("p6", "move", invite)];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    const res = await POST(req("POST", "/api/ops/proposals/p5/decide", { decision: "approve" }), ctx("p5"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "approved", applied: "manual" });
    const mv = await POST(req("POST", "/api/ops/proposals/p6/decide", { decision: "approve" }), ctx("p6"));
    expect(await mv.json()).toMatchObject({ state: "approved", applied: "manual" });
    expect(googleCreates()).toHaveLength(0);
    expect(decideCalls()).toHaveLength(2);
  });

  it("AC-6.5 loose or out-of-range dates are not applied: zone-less, non-ISO, years away", async () => {
    const { viewOf } = await import("@/lib/ops/proposals");
    const v = (d: Record<string, unknown>) => viewOf(prop("x", "add", d) as never);
    expect(v({ start_at: "Nov 25", end_at: "Nov 26" }).applicable).toBe(false);
    expect(v({ start_at: "2026-11-25T20:00", end_at: "2026-11-25T21:00" }).applicable).toBe(false);
    expect(v({ start_at: "2031-01-01T20:00:00Z", end_at: "2031-01-01T21:00:00Z" }).applicable).toBe(false);
    expect(v({ start_at: "2020-01-01T20:00:00Z", end_at: "2020-01-01T21:00:00Z" }).applicable).toBe(false);
    expect(v({ start_at: "+275760-09-13T00:00:00Z", end_at: "+275760-09-13T01:00:00Z" }).applicable).toBe(false);
    expect(v({ start_at: "2026-11-25T15:00:00-05:00", end_at: "2026-11-25T16:00:00-05:00" })).toMatchObject({ applicable: true, start_at: "2026-11-25T20:00:00.000Z" });
  });

  it("AC-6.3 a click and the sweep at the same time create one event", async () => {
    proposals = [prop("p1", "add", invite)];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    const { sweepApprovedProposals } = await import("@/lib/ops/proposals");
    const click = POST(req("POST", "/api/ops/proposals/p1/decide", { decision: "approve" }), ctx("p1"));
    await new Promise((r) => setTimeout(r, 0));
    await Promise.all([click, sweepApprovedProposals(db), sweepApprovedProposals(db)]);
    expect(googleCreates()).toHaveLength(1);
  });

  it("AC-6.3 one proposal that fails to apply does not block the others; old approvals are skipped", async () => {
    const old = { ...prop("p0", "add", invite, "approved"), decided_at: "2026-11-01T00:00:00.000Z" };
    proposals = [old, prop("bad", "add", { start_at: "2026-11-25T20:00:00.000Z", end_at: "2026-11-25T21:00:00.000Z", fail: true }, "approved"), prop("good", "add", invite, "approved")];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if ((init?.method ?? "GET") === "POST" && body?.extendedProperties?.private?.opsProposalId === "bad") return new Response(JSON.stringify({ error: { code: 400 } }), { status: 400 });
      return real(input, init);
    });
    const { sweepApprovedProposals } = await import("@/lib/ops/proposals");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    try {
      await sweepApprovedProposals(db);
    } finally {
      vi.useRealTimers();
    }
    const ids = googleCreates().map((c) => (c.body as { extendedProperties: { private: Record<string, string> } }).extendedProperties.private.opsProposalId);
    expect(ids).toEqual(["good"]);
  });

  it("AC-6.2 an approved event is busy time for the scheduler, so no block is planned over it", async () => {
    proposals = [prop("p9", "add", invite)];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    expect((await POST(req("POST", "/api/ops/proposals/p9/decide", { decision: "approve" }), ctx("p9"))).status).toBe(200);
    const { busyFor } = await import("@/lib/ops/busy");
    const uid = (db.prepare("SELECT id FROM users LIMIT 1").get() as { id: string }).id;
    const spans = busyFor(db, uid, "2026-11-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z");
    expect(spans.some((s) => Date.parse(s.start) === Date.parse(invite.start_at as string) && Date.parse(s.end) === Date.parse(invite.end_at as string))).toBe(true);
  });

  it("AC-14.2 the hub schedule sync sends an approved event as a calendar event", async () => {
    proposals = [prop("p10", "add", invite)];
    const { POST } = await import("@/app/api/ops/proposals/[id]/decide/route");
    expect((await POST(req("POST", "/api/ops/proposals/p10/decide", { decision: "approve" }), ctx("p10"))).status).toBe(200);
    const { syncSchedule } = await import("@/lib/ops/sync");
    await syncSchedule(db, U, new Date(NOW));
    const put = calls.find((c) => c.method === "PUT" && c.url.pathname === "/v1/schedule");
    expect(put).toBeDefined();
    const events = (put!.body as { events: { start_at: string; end_at: string; title: string }[] }).events;
    expect(events.some((e) => Date.parse(e.start_at) === Date.parse(invite.start_at) && Date.parse(e.end_at) === Date.parse(invite.end_at) && e.title === "Proposal p10")).toBe(true);
  });
});
