import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadWorkflow } from "@/lib/ops/workflow";

const text = readFileSync(join(process.cwd(), "tests/fixtures/workflow.json"), "utf8");
type Json = Record<string, unknown>;
type Raw = { version: number; views: { steps: Json[]; arrows: Json[]; roles: Json[] }[] };
const edited = (edit: (d: Raw) => void) => {
  const d = JSON.parse(text) as Raw;
  edit(d);
  return JSON.stringify(d);
};
const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

beforeEach(() => warn.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("loadWorkflow", () => {
  it("reads both views from ops-controller main, cached an hour", async () => {
    answer(text);
    const flow = await loadWorkflow();
    expect(flow?.map((v) => v.id)).toEqual(["today", "managed"]);
    expect(flow![0].roles.map((r) => r.id)).toContain("builder");
    const [url, init] = vi.mocked(fetch).mock.calls[0] as unknown as [string, { next: unknown; signal: unknown }];
    expect(url).toBe("https://raw.githubusercontent.com/milosanokklis-debug/ops-controller/main/docs/workflow.json");
    expect(init.next).toEqual({ revalidate: 3600 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a timeout gives null and a warning", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); }));
    expect(await loadWorkflow()).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("timed out"));
  });

  it.each<[string, string, number?]>([
    ["a 404", "Not Found", 404],
    ["text that is not JSON", "<html>"],
    ["version 2", edited((d) => { d.version = 2; })],
    ["an arrow to an unknown step", edited((d) => { d.views[0].arrows[0].to = "nowhere"; })],
    ["a step with an unknown actor", edited((d) => { d.views[0].steps[0].actor = "nobody"; })],
    ["an unknown status", edited((d) => { d.views[1].steps[0].status = "maybe"; })],
    ["a role without its list", edited((d) => { delete d.views[0].roles[0].may; })],
    ["two steps with one id", edited((d) => { d.views[0].steps[1].id = d.views[0].steps[0].id; })],
    ["a missing view", edited((d) => { d.views.pop(); })],
    ["a source outside the repo", edited((d) => { d.views[0].roles[0].source = "../../../evil"; })],
  ])("%s gives null and a warning", async (_name, body, status) => {
    answer(body, status);
    expect(await loadWorkflow()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
