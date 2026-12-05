import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The polled board and dashboard read the hub's job list only when its change stamp moved, or every 300 s. */
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const T0 = Date.parse("2026-12-05T12:00:00Z");

let seq = 7;
let changesStatus = 200;
let jobsCalls = 0;
let changesCalls: string[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  Object.assign(process.env, ENV);
  seq = 7;
  changesStatus = 200;
  jobsCalls = 0;
  changesCalls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    if (url.pathname === "/v1/changes") {
      changesCalls.push(url.search);
      if (changesStatus !== 200) return Response.json({ error: "not_found", detail: "" }, { status: changesStatus });
      const since = url.searchParams.get("since");
      return Response.json({ seq, changed: since === null || Number(since) !== seq });
    }
    if (url.pathname === "/v1/jobs") {
      jobsCalls++;
      return Response.json([{ id: `j-${jobsCalls}` }]);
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
  return r.value.map((j) => j.id);
}

describe("gatedJobs", () => {
  it("no change: the second read sends no jobs fetch and returns the last list", async () => {
    expect(await read()).toEqual(["j-1"]);
    expect(await read()).toEqual(["j-1"]);
    expect(jobsCalls).toBe(1);
    expect(changesCalls).toEqual(["", "?since=7"]);
  });

  it("a bumped change stamp means exactly one jobs fetch", async () => {
    await read();
    seq = 8;
    expect(await read()).toEqual(["j-2"]);
    expect(await read()).toEqual(["j-2"]);
    expect(jobsCalls).toBe(2);
  });

  it("300 s without a change means one jobs fetch", async () => {
    await read();
    vi.setSystemTime(T0 + 299_000);
    await read();
    expect(jobsCalls).toBe(1);
    vi.setSystemTime(T0 + 300_000);
    expect(await read()).toEqual(["j-2"]);
    expect(jobsCalls).toBe(2);
  });

  it("a hub without GET /changes (404) gets the full read every time", async () => {
    changesStatus = 404;
    await read();
    await read();
    expect(jobsCalls).toBe(2);
  });
});
