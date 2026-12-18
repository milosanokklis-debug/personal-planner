// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentsPane } from "@/components/work-mode/agents-pane";

afterEach(cleanup);

describe("AgentsPane and PLANNER_ENABLED", () => {
  it("planner off: no link to /ops/chat, a note instead; Talk to this agent links stay", () => {
    const { container } = render(<AgentsPane lane="personal" plannerOn={false} />);
    expect(container.querySelector('a[href="/ops/chat"]')).toBeNull();
    const card = screen.getByRole("article", { name: "concierge" });
    expect(within(card).getByText("Web chat is hidden while the planner is off")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Talk to this agent" }).length).toBeGreaterThan(0);
  });

  it("planner on: the concierge Start chat link to /ops/chat is there", () => {
    render(<AgentsPane lane="personal" plannerOn />);
    const card = screen.getByRole("article", { name: "concierge" });
    expect(within(card).getByRole("link", { name: /Start chat/ }).getAttribute("href")).toBe("/ops/chat");
  });
});
