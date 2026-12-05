import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The polled board and dashboard keep one job list: a full GET /v1/jobs every 1800 s, and after a hub change (GET
 * /changes) only the jobs changed since the newest time seen on a job, minus 60 s (hub v3.45 updated_since), merged by id.
 */
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const T0 = Date.parse("2026-12-05T12:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

type HubJob = { id: string; state: string; last_activity_at: string | null; questions: { asked_at: string; answered_at: string | null }[]; flags: { set_at: string; cleared_at: string | null }[]; progress: { at: string }[] };
const job = (id: string, s: number, over: Partial<HubJob> = {}): HubJob => ({ id, state: "building", last_activity_at: at(s), questions: [], flags: [], progress: [], ...over });

let hub: HubJob[] = [];
let seq = 7;
let changesStatus = 200;
let sinceStatus = 200;
let reads: string[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  Object.assign(process.env, ENV);
  hub = [job("a", -600), job("b", -300)];
  seq = 7;
  changesStatus = 200;
  sinceStatus = 200;
  reads = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    if (url.pathname === "/v1/changes") {
      if (changesStatus !== 200) return Response.json({ error: "not_found", detail: "" }, { status: changesStatus });
      const since = url.searchParams.get("since");
      return Response.json({ seq, changed: since === null || Number(since) !== seq });
    }
    if (url.pathname === "/v1/jobs") {
      const since = url.searchParams.get("updated_since");
      reads.push(since === null ? "full" : `since ${since}`);
      if (since === null) return Response.json(hub);
      if (sinceStatus !== 200) return Response.json({ error: "bad_body", detail: "unknown field(s): updated_since" }, { status: sinceStatus });
      // The fake hub's change time of a job is its newest time.
      const newest = (j: HubJob) => [j.last_activity_at ?? "", ...j.questions.flatMap((q) => [q.asked_at, q.answered_at ?? ""]), ...j.flags.flatMap((f) => [f.set_at, f.cleared_at ?? ""]), ...j.progress.map((p) => p.at)].sort().at(-1)!;
      return Response.json(hub.filter((j) => newest(j) >= since));
    }
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

async function read() {
  const { withHub } = await import("@/lib/ops/hub");
  const { gatedJobs } = await import("@/lib/ops/jobs-gate");
  const r = await withHub((c) => gatedJobs(c));
  if (!r.ok) throw new Error(`hub call failed: ${JSON.stringify(r)}`);
  return r.value.map((j) => `${j.id}:${j.state}`);
}

describe("gatedJobs", () => {
  it("no change: no jobs read after the first full read", async () => {
    expect(await read()).toEqual(["a:building", "b:building"]);
    expect(await read()).toEqual(["a:building", "b:building"]);
    expect(reads).toEqual(["full"]);
  });

  it("after a change: only the changed jobs, since the newest time seen minus 60 s; a changed job is replaced in place, a new one added", async () => {
    await read();
    vi.setSystemTime(T0 + 30_000);
    hub = [job("a", 20, { state: "review" }), job("b", -300), job("c", 25)];
    seq = 8;
    expect(await read()).toEqual(["a:review", "b:building", "c:building"]);
    expect(reads).toEqual(["full", `since ${at(-300 - 60)}`]);
  });

  it("a job that becomes done is updated, not left stale; question, flag and progress times move the cursor", async () => {
    await read();
    hub = [job("a", -600, { state: "done", progress: [{ at: at(10) }] }), job("b", -300, { flags: [{ set_at: at(-200), cleared_at: at(15) }] })];
    seq = 8;
    expect(await read()).toEqual(["a:done", "b:building"]);
    seq = 9;
    await read();
    expect(reads.at(-1)).toBe(`since ${at(15 - 60)}`);
  });

  it("a full read at least every 1800 s", async () => {
    await read();
    vi.setSystemTime(T0 + 1_799_000);
    await read();
    expect(reads).toEqual(["full"]);
    vi.setSystemTime(T0 + 1_800_000);
    await read();
    expect(reads).toEqual(["full", "full"]);
  });

  it("a hub without GET /changes gets the full read every time", async () => {
    changesStatus = 404;
    await read();
    await read();
    expect(reads).toEqual(["full", "full"]);
  });

  it("a hub without updated_since (422) gets a full read after each change", async () => {
    sinceStatus = 422;
    await read();
    seq = 8;
    hub = [job("a", 20, { state: "review" }), job("b", -300)];
    expect(await read()).toEqual(["a:review", "b:building"]);
    expect(reads).toEqual(["full", `since ${at(-300 - 60)}`, "full"]);
  });
});
