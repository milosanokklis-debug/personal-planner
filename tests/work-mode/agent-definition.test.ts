import { afterEach, describe, expect, it, vi } from "vitest";
import { definitionHref, loadDefinition } from "@/lib/ops/agent-definition";

const FILE = `---
name: agent-maker
description: Makes agents.
tools: Read, Bash, Agent(kit-code:reviewer, Explore), mcp__x__*
skills: make-agent
model: sonnet
---

You are the agent maker. <script>alert(1)</script>
`;

afterEach(() => vi.unstubAllGlobals());

describe("agent definition", () => {
  it("fetches the raw file server-side with an hourly revalidate and parses tools and model", async () => {
    const fetchMock = vi.fn(async () => new Response(FILE, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const d = await loadDefinition("agents/agent-maker.md");
    expect(fetchMock).toHaveBeenCalledWith("https://raw.githubusercontent.com/milosanokklis-debug/ops-controller/main/agents/agent-maker.md", expect.objectContaining({ next: { revalidate: 3600 } }));
    expect(d).toEqual({ text: FILE, tools: ["Read", "Bash", "Agent(kit-code:reviewer, Explore)", "mcp__x__*"], model: "sonnet" });
  });

  it("a file without a model key has model null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(FILE.replace("model: sonnet\n", ""), { status: 200 })));
    expect((await loadDefinition("agents/agent-maker.md"))?.model).toBeNull();
  });

  it("a failed fetch returns null", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 404 })));
    expect(await loadDefinition("agents/agent-maker.md")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadDefinition("agents/agent-maker.md")).toBeNull();
  });

  it("links the file on GitHub", () => {
    expect(definitionHref("agents/qualifier.md")).toBe("https://github.com/milosanokklis-debug/ops-controller/blob/main/agents/qualifier.md");
  });
});
