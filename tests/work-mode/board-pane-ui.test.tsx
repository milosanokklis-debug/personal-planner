// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card, Overview } from "@/lib/ops/work-mode-overview";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import { BoardPane } from "@/components/work-mode/board-pane";

const done = (id: string, over: Partial<Card> = {}): Card => ({
  id, title: `Job ${id}`, state: "done", column: "done", group: "o/web", repo: "o/web", relatedRepos: [], prUrls: [], createdAt: "2026-12-01T12:00:00Z", closedAt: "2026-12-15T17:00:00Z", ...over,
});
const OV: Overview = {
  lane: "work", capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }],
  cards: [
    done("a", { title: "<b>Add login</b>", prUrls: ["https://github.com/o/web/pull/7"], relatedRepos: ["o/api"] }),
    done("b", { group: "p1", closedAt: "2026-12-14T17:00:00Z" }),
    done("c", { closedAt: "2026-12-08T17:00:00Z" }),
    done("x", { state: "cancelled", closedAt: "2026-12-07T17:00:00Z" }),
  ],
};
const show = (query: string, over: Partial<Overview> = {}, props: Partial<React.ComponentProps<typeof BoardPane>> = {}) => {
  nav.query = query;
  window.history.replaceState(null, "", `/ops/work-mode/board?${query}`);
  render(<BoardPane overview={{ ...OV, ...over }} period="30" routine={false} repos={[]} {...props} />);
};

beforeEach(() => { nav.push.mockReset(); nav.refresh.mockReset(); });
afterEach(cleanup);

describe("the Board's Done view", () => {
  it("lists closed jobs by project and week, newest first, with date, repo and PR link", () => {
    show("view=done");
    const web = screen.getByRole("region", { name: "o/web" });
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")).filter(Boolean)).toEqual(["o/web", "Checkout"]);
    expect(within(web).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Week of Dec 14, 2026", "Week of Dec 7, 2026"]);
    const row = within(web).getAllByRole("listitem")[0];
    expect(within(row).getByRole("link", { name: "<b>Add login</b>" }).getAttribute("href")).toBe("/ops/work-mode/job/a");
    expect(within(row).getByRole("link", { name: "PR #7 of <b>Add login</b>" }).getAttribute("href")).toBe("https://github.com/o/web/pull/7");
    expect(row.textContent).toContain("Dec 15, 12:00 PM");
    expect(row.textContent).toContain("o/web");
    expect(row.textContent).toContain("o/api");
    expect(within(web).getByText("cancelled")).toBeTruthy();
  });

  it("groups by month and narrows to the project from the URL", () => {
    show("view=done&group=month&project=p1");
    expect(screen.queryByRole("region", { name: "o/web" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Checkout" })).getByRole("heading", { level: 3 }).textContent).toBe("December 2026");
  });

  it("keeps every choice in the URL, quick ones too: project and group in place, period and routine through the server", () => {
    show("view=done&lane=work");
    fireEvent.change(screen.getByLabelText("Project or repo"), { target: { value: "p1" } });
    expect(window.location.search).toBe("?view=done&lane=work&project=p1");
    fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "month" } });
    expect(window.location.search).toBe("?view=done&lane=work&project=p1&group=month");
    expect(nav.push).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "all" } });
    expect(nav.push).toHaveBeenLastCalledWith("/ops/work-mode/board?view=done&lane=work&project=p1&group=month&period=all");
    fireEvent.click(screen.getByLabelText("Show routine and cancelled jobs"));
    expect(nav.push).toHaveBeenLastCalledWith("/ops/work-mode/board?view=done&lane=work&project=p1&group=month&routine=1");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows a new period or routine choice while the hub is still being read", async () => {
    let arrived = () => {};
    nav.push.mockImplementation(() => React.startTransition(() => new Promise<void>((r) => { arrived = r; })));
    show("view=done");
    fireEvent.click(screen.getByLabelText("Show routine and cancelled jobs"));
    expect(screen.getByLabelText<HTMLInputElement>("Show routine and cancelled jobs").checked).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Refresh" }).disabled).toBe(true);
    await act(async () => arrived());
  });

  it("says so when nothing is finished, and when the list is cut", () => {
    show("view=done", { cards: [] });
    expect(screen.getByText("No finished jobs for this choice.")).toBeTruthy();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
    cleanup();
    show("view=done", { capped: true });
    expect(screen.getByText(/Showing the newest 1000/)).toBeTruthy();
  });
});
