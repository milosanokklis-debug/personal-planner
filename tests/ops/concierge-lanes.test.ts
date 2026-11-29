import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEYS = ["CONCIERGE_URL", "CONCIERGE_ACCESS_CLIENT_ID", "CONCIERGE_ACCESS_CLIENT_SECRET", "WORK_CONCIERGE_URL", "WORK_CONCIERGE_ACCESS_CLIENT_ID", "WORK_CONCIERGE_ACCESS_CLIENT_SECRET"];
const DEFAULT = { CONCIERGE_URL: "https://concierge.test", CONCIERGE_ACCESS_CLIENT_ID: "kid", CONCIERGE_ACCESS_CLIENT_SECRET: "ksecret" };
type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let sent: Sent[] = [];
const msg = { conversation_id: "c1", message_id: "m1", text: "hi" };

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, DEFAULT);
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return Response.json({ reply: "ok" });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of KEYS) delete process.env[k];
});

describe("per-lane concierge", () => {
  it("with WORK_CONCIERGE_URL, a work message goes there with the work Access token only", async () => {
    Object.assign(process.env, { WORK_CONCIERGE_URL: "https://work-concierge.test/", WORK_CONCIERGE_ACCESS_CLIENT_ID: "wid", WORK_CONCIERGE_ACCESS_CLIENT_SECRET: "wsecret" });
    const { sendToConcierge } = await import("@/lib/ops/concierge");
    expect((await sendToConcierge(msg, "work")).ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://work-concierge.test/message");
    expect(sent[0].headers).toEqual({ "content-type": "application/json", "CF-Access-Client-Id": "wid", "CF-Access-Client-Secret": "wsecret" });
    expect(sent[0].body).toEqual({ ...msg, source: "web", lane: "work" });
  });

  it("never sends the default Access token to the work URL, even when the work token is missing", async () => {
    process.env.WORK_CONCIERGE_URL = "https://work-concierge.test";
    const { sendToConcierge } = await import("@/lib/ops/concierge");
    await sendToConcierge(msg, "work");
    expect(sent[0].url).toBe("https://work-concierge.test/message");
    expect(sent[0].headers).toEqual({ "content-type": "application/json" });
    expect(JSON.stringify(sent[0])).not.toContain("ksecret");
  });

  it("without WORK_CONCIERGE_URL, a work message goes to CONCIERGE_URL with lane work in the body", async () => {
    const { sendToConcierge } = await import("@/lib/ops/concierge");
    await sendToConcierge(msg, "work");
    expect(sent[0].url).toBe("https://concierge.test/message");
    expect(sent[0].headers["CF-Access-Client-Id"]).toBe("kid");
    expect(sent[0].body).toEqual({ ...msg, source: "web", lane: "work" });
  });

  it("a non-https work URL falls back to CONCIERGE_URL", async () => {
    Object.assign(process.env, { WORK_CONCIERGE_URL: "http://work-concierge.test", WORK_CONCIERGE_ACCESS_CLIENT_ID: "wid", WORK_CONCIERGE_ACCESS_CLIENT_SECRET: "wsecret" });
    const { sendToConcierge } = await import("@/lib/ops/concierge");
    await sendToConcierge(msg, "work");
    expect(sent[0].url).toBe("https://concierge.test/message");
    expect(sent[0].headers["CF-Access-Client-Id"]).toBe("kid");
    expect(sent[0].body.lane).toBe("work");
  });

  it("a personal message always goes to CONCIERGE_URL; no lane (chat) sends no lane field", async () => {
    Object.assign(process.env, { WORK_CONCIERGE_URL: "https://work-concierge.test", WORK_CONCIERGE_ACCESS_CLIENT_ID: "wid", WORK_CONCIERGE_ACCESS_CLIENT_SECRET: "wsecret" });
    const { sendToConcierge } = await import("@/lib/ops/concierge");
    await sendToConcierge(msg, "personal");
    await sendToConcierge(msg);
    expect(sent.map((s) => s.url)).toEqual(["https://concierge.test/message", "https://concierge.test/message"]);
    expect(sent.map((s) => s.headers["CF-Access-Client-Id"])).toEqual(["kid", "kid"]);
    expect(sent[0].body.lane).toBe("personal");
    expect("lane" in sent[1].body).toBe(false);
  });

  it("conciergeConfigured(lane) follows the same choice", async () => {
    const { conciergeConfig, conciergeConfigured } = await import("@/lib/ops/concierge");
    delete process.env.CONCIERGE_URL;
    expect(conciergeConfigured("work")).toBe(false);
    process.env.WORK_CONCIERGE_URL = "https://work-concierge.test";
    expect(conciergeConfigured("work")).toBe(true);
    expect(conciergeConfigured("personal")).toBe(false);
    expect(conciergeConfigured()).toBe(false);
    expect(conciergeConfig()).toBeNull();
  });
});

describe("conciergeConversationId", () => {
  const RE = /^[A-Za-z0-9_-]{1,64}$/;
  it("passes ids the concierge accepts through unchanged", async () => {
    const { conciergeConversationId } = await import("@/lib/ops/concierge");
    for (const id of ["personal", "owner", "owner-1732000000-abc123"]) expect(conciergeConversationId(id)).toBe(id);
  });

  it("maps work:<owner>/<repo> to a deterministic, valid, collision-safe id", async () => {
    const { conciergeConversationId } = await import("@/lib/ops/concierge");
    const ids = ["work:owner/repo", "work:a-b/c", "work:a/b-c", `work:${"o".repeat(100)}/${"r".repeat(100)}`, "work:Some.Org/repo.with.dots_and-dash", "work:"];
    const out = ids.map(conciergeConversationId);
    for (const o of out) expect(o).toMatch(RE);
    expect(new Set(out).size).toBe(ids.length);
    expect(conciergeConversationId("work:a-b/c")).not.toBe(conciergeConversationId("work:a/b-c"));
    expect(conciergeConversationId("work:owner/repo")).toBe(conciergeConversationId("work:owner/repo"));
    expect(conciergeConversationId("work:owner/repo")).toMatch(/^work-owner-repo-[0-9a-f]+$/);
  });
});
