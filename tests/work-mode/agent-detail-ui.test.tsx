// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRun } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/agents/x", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { AgentDetailPane } from "@/components/work-mode/agent-detail-pane";
import { AGENTS } from "@/lib/ops/agents";

const agent = (id: string) => AGENTS.find((a) => a.id === id)!;
let calls: { url: string; body: Record<string, unknown> }[] = [];
let answer: { status: number; body: unknown } = { status: 201, body: { id: "j42" } };
beforeEach(() => {
  calls = [];
  answer = { status: 201, body: { id: "j42" } };
  nav.push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const run = { id: 1, run_key: "r1", role: "builder", agent: "agent-maker", job_id: "j7", job_title: "Make the X agent", started_at: "2026-12-18T10:00:00.000Z", ended_at: "2026-12-18T10:30:00.000Z", outcome: "done", model: "opus", running: false } as unknown as AgentRun;

describe("agent detail page", () => {
  it("agent-maker: a workflow Run posts the right job and opens it", async () => {
    render(<AgentDetailPane agent={agent("agent-maker")} lane="hub" runs={[run]} definition={{ text: "---\nname: agent-maker\n---\nbody", tools: ["Read", "Bash"], model: null }} />);
    expect((screen.getByLabelText("Repo") as HTMLInputElement).value).toBe("milosanokklis-debug/ops-controller");
    fireEvent.change(screen.getByLabelText("Task"), { target: { value: "A review pipeline with a drafter and a critic" } });
    fireEvent.click(screen.getByRole("radio", { name: "A workflow" }));
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/job/j42"));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/ops/coding");
    expect(calls[0].body).toMatchObject({ lane: "hub", requested_agent: "agent-maker", repo: "milosanokklis-debug/ops-controller" });
    expect(calls[0].body).not.toHaveProperty("drive");
    expect(screen.queryByRole("group", { name: "Drive" })).toBeNull();
    expect(String(calls[0].body.description)).toMatch(/^Make a workflow: A review pipeline/);
    expect(String(calls[0].body.title)).toBeTruthy();
  });

  it("shows tools, tier, the last runs linked to their jobs and the definition as plain text", () => {
    render(<AgentDetailPane agent={agent("agent-maker")} lane="hub" runs={[run]} definition={{ text: "<b>raw</b> body", tools: ["Read", "Bash"], model: null }} />);
    expect(screen.getByText("Read, Bash")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Make the X agent" }).getAttribute("href")).toBe("/ops/work-mode/job/j7");
    expect(screen.getByText("<b>raw</b> body")).toBeTruthy();
    expect(screen.getByRole("link", { name: /agents\/agent-maker\.md/ }).getAttribute("href")).toBe("https://github.com/milosanokklis-debug/ops-controller/blob/main/agents/agent-maker.md");
  });

  it("a failed definition fetch shows only the GitHub link", () => {
    render(<AgentDetailPane agent={agent("qualifier")} lane="hub" runs={[]} definition={null} />);
    expect(screen.getByRole("link", { name: /agents\/qualifier\.md/ })).toBeTruthy();
    expect(screen.getByText(/No runs/)).toBeTruthy();
  });

  it.each(["canvas", "email", "scholarships", "speech", "concierge"])("%s links to its source folder in ops-qol-agents", (id) => {
    render(<AgentDetailPane agent={agent(id)} lane="personal" runs={[]} definition={null} />);
    expect(screen.getByRole("link", { name: `src/${id} on GitHub` }).getAttribute("href")).toBe(`https://github.com/milosanokklis-debug/ops-qol-agents/tree/main/src/${id}`);
  });

  it("qualifier: no Run button, the why text instead", () => {
    render(<AgentDetailPane agent={agent("qualifier")} lane="hub" runs={[]} definition={null} />);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    expect(screen.getByText(/Started by the hub for each new job/)).toBeTruthy();
  });

  it.each(["canvas", "email", "scholarships"])("%s: Run links to its run now, schedule and settings on the timer agents page", (id) => {
    render(<AgentDetailPane agent={agent(id)} lane="personal" runs={[]} definition={null} />);
    expect(screen.getByRole("link", { name: "Run now, schedule and settings" }).getAttribute("href")).toBe(`/ops/work-mode/agents/timers#${id}`);
    expect(screen.queryByText(/Can't be started by hand/)).toBeNull();
  });

  it("the hub's refusal shows in the form", async () => {
    answer = { status: 422, body: { error: "not_hub_repo" } };
    render(<AgentDetailPane agent={agent("agent-researcher")} lane="hub" runs={[]} definition={null} />);
    fireEvent.change(screen.getByLabelText("Task"), { target: { value: "Research X" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/not on the hub repos list/);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("an auditor posts its target to the existing test-run route", async () => {
    render(<AgentDetailPane agent={agent("hub-improver")} lane="hub" runs={[]} definition={null} />);
    const form = screen.getByRole("form", { name: /Run hub-improver/ });
    fireEvent.change(within(form).getByLabelText("Target"), { target: { value: "system" } });
    fireEvent.click(within(form).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/job/j42"));
    expect(calls[0]).toEqual({ url: "/api/ops/hub-admin/auditors/hub-improver/test", body: { target: "system" } });
  });
});
