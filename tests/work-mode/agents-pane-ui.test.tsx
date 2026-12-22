// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentsPane } from "@/components/work-mode/agents-pane";
import { AGENTS } from "@/lib/ops/agents";

afterEach(cleanup);

describe("AgentsPane", () => {
  it("has one heading per group", () => {
    render(<AgentsPane lane="hub" />);
    for (const name of ["Coding agents", "Life agents", "Chat agents"]) expect(screen.getByRole("heading", { name })).toBeTruthy();
  });

  it("each card's title links to its detail page in the lane", () => {
    render(<AgentsPane lane="work" />);
    for (const a of AGENTS) {
      const card = screen.getByRole("article", { name: a.id });
      expect(within(card).getByRole("link", { name: a.id }).getAttribute("href"), a.id).toBe(`/ops/work-mode/agents/${a.id}?lane=work`);
    }
  });

  it("the helpers have their own group", () => {
    render(<AgentsPane lane="hub" />);
    expect(screen.getByRole("heading", { name: "Helper agents" })).toBeTruthy();
  });

  it("the concierge card has a Start chat link to /ops/chat", () => {
    render(<AgentsPane lane="hub" />);
    const card = screen.getByRole("article", { name: "concierge" });
    expect(within(card).getByRole("link", { name: /Start chat/ }).getAttribute("href")).toBe("/ops/chat");
  });

  it("the builder card says it runs on jobs and has no Start chat link", () => {
    render(<AgentsPane lane="hub" />);
    const card = screen.getByRole("article", { name: "builder" });
    expect(within(card).getByText("Runs on jobs, not chat")).toBeTruthy();
    expect(within(card).queryByRole("link", { name: /Start chat/ })).toBeNull();
  });

  it("opening a card shows its how points", () => {
    render(<AgentsPane lane="hub" />);
    const card = screen.getByRole("article", { name: "builder" });
    const first = AGENTS.find((a) => a.id === "builder")!.how[0];
    expect(within(card).queryByText(first)).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: /How it works/ }));
    expect(within(card).getByText(first)).toBeTruthy();
  });

  it("a deprecated agent is badged Deprecated, the builder is not", () => {
    const old = AGENTS.find((a) => a.id === "local-builder")!;
    old.deprecated = true;
    try {
      render(<AgentsPane lane="hub" />);
    } finally {
      delete old.deprecated;
    }
    expect(within(screen.getByRole("article", { name: "local-builder" })).getByText("Deprecated")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "builder" })).queryByText("Deprecated")).toBeNull();
  });

  it("only the stage agents have Talk to this agent", () => {
    render(<AgentsPane lane="hub" />);
    const talk = (name: string | RegExp) => within(screen.getByRole("article", { name })).queryByRole("link", { name: "Talk to this agent" });
    expect(talk("ui-tokens")?.getAttribute("href")).toBe("/ops/work-mode/new?lane=hub&agent=ui-tokens");
    expect(talk("local-builder")).toBeNull();
    expect(talk("agent-maker")).toBeNull();
  });

  it("the timer agents (canvas, email, scholarships) link to their schedule and settings", () => {
    render(<AgentsPane lane="hub" />);
    const link = (name: string) => within(screen.getByRole("article", { name })).queryByRole("link", { name: "Schedule and settings" });
    for (const id of ["canvas", "email", "scholarships"]) expect(link(id)?.getAttribute("href")).toBe(`/ops/work-mode/agents/timers#${id}`);
    expect(link("speech")).toBeNull();
  });
});
