// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FeedHealthCard } from "@/components/work-mode/feed-health-card";
import type { FeedHealthCard as Card } from "@/lib/ops/feed-health";

afterEach(cleanup);

const FAILING: Card = {
  tone: "red",
  rows: [
    { label: "Canvas", status: "failing", lastOk: "2026-12-17T15:00:00Z",
      task: { errorClass: "signed_out", error: "Canvas shows a sign-in page", nextStep: "Sign in to Canvas on zeepo" } },
    { label: "school", status: "ok", lastOk: "2026-12-18T10:00:00Z", task: null },
  ],
};

describe("FeedHealthCard", () => {
  it("shows each row with last ok, the open task's class, error and next step, a red tone and the Tasks link", () => {
    render(<FeedHealthCard health={FAILING} />);
    const card = screen.getByRole("region", { name: "Canvas and email" });
    expect(card.getAttribute("data-tone")).toBe("red");
    const canvas = within(card).getByRole("listitem", { name: /Canvas/ });
    expect(within(canvas).getByText("signed_out")).toBeTruthy();
    expect(within(canvas).getByText("Canvas shows a sign-in page")).toBeTruthy();
    expect(within(canvas).getByText(/Sign in to Canvas on zeepo/)).toBeTruthy();
    expect(within(canvas).getByText(/failing/)).toBeTruthy();
    const school = within(card).getByRole("listitem", { name: /school/ });
    expect(within(school).getByText(/^ok$/)).toBeTruthy();
    expect(within(card).getAllByText(/last ok/)).toHaveLength(2);
    expect(within(card).getByRole("link", { name: /tasks/i }).getAttribute("href")).toBe("/ops/work-mode/tasks");
  });

  it("a row with no last ok run says so", () => {
    render(<FeedHealthCard health={{ tone: "muted", rows: [{ label: "Canvas", status: "no_data", lastOk: null, task: null }] }} />);
    expect(screen.getByRole("region", { name: "Canvas and email" }).getAttribute("data-tone")).toBe("muted");
    expect(screen.getByText(/no ok run yet/)).toBeTruthy();
  });

  it("a hub failure shows Health data unavailable and keeps the Tasks link", () => {
    render(<FeedHealthCard health={null} />);
    const card = screen.getByRole("region", { name: "Canvas and email" });
    expect(within(card).getByText("Health data unavailable")).toBeTruthy();
    expect(card.getAttribute("data-tone")).toBe("muted");
    expect(within(card).getByRole("link", { name: /tasks/i }).getAttribute("href")).toBe("/ops/work-mode/tasks");
  });
});
