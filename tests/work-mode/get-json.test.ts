import { afterEach, describe, expect, it, vi } from "vitest";
import { getJson, postJson } from "@/components/work-mode/bits";

const NO_ANSWER = "The planner did not answer.";
const answer = (body: string | null, status: number) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
afterEach(() => vi.unstubAllGlobals());

describe("getJson", () => {
  it.each([["an HTML error page", "<h1>Bad gateway</h1>", 502], ["an empty error", null, 500], ["an HTML 404", "<h1>Not found</h1>", 404], ["an unreadable 200", "<h1>Sign in</h1>", 200]])("%s is no answer from the planner, with its status", async (_, body, status) => {
    answer(body, status);
    expect(await getJson("/api/x")).toEqual({ ok: false, error: NO_ANSWER, status });
  });

  it("gives the route's own error as text and code, and the body of a good answer", async () => {
    answer('{"error":"boom"}', 502);
    expect(await getJson("/api/x")).toEqual({ ok: false, error: "Failed: boom", status: 502, code: "boom" });
    answer('{"a":1}', 200);
    expect(await getJson("/api/x")).toEqual({ ok: true, value: { a: 1 } });
  });

  it("has no status when the request itself failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await getJson("/api/x")).toEqual({ ok: false, error: NO_ANSWER });
  });
});

describe("postJson", () => {
  it("names the status of an unreadable error, and takes a good answer without a body", async () => {
    answer("<h1>Bad gateway</h1>", 502);
    expect(await postJson("/api/x")).toMatchObject({ ok: false, error: "Failed (502).", status: 502 });
    answer(null, 200);
    expect(await postJson("/api/x")).toEqual({ ok: true, value: {} });
  });
});
