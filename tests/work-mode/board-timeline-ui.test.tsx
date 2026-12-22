// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobState } from "@/lib/ops/job-state";
import type { Card, ColumnKey, Overview } from "@/lib/ops/work-mode-overview";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import { BoardPane } from "@/components/work-mode/board-pane";

const card = (id: string, column: ColumnKey, state: JobState, over: Partial<Card> = {}): Card => ({
  id, title: `Job ${id}`, state, column, group: "p1", repo: "o/web", relatedRepos: [], prUrls: [], createdAt: "2026-12-10T17:00:00Z", closedAt: null, ...over,
});
const OV: Overview = {
  lane: "work", capped: true, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }],
  cards: [
    card("idea", "ideas", "draft"), card("ready", "planned", "ready"), card("approve", "planned", "awaiting_approval", { createdAt: "2026-12-09T17:00:00Z" }),
    card("review", "in_review", "review"), card("build", "in_progress", "building"), card("asks", "in_progress", "questions", { createdAt: "2026-12-08T17:00:00Z" }), card("elsewhere", "in_progress", "building", { group: "o/web" }),
  ],
};
const ENDED = [
  card("new", "done", "done", { closedAt: "2026-12-15T17:00:00Z", title: "<b>Add login</b>" }), card("broke", "done", "dead", { closedAt: "2026-12-15T15:00:00Z" }),
  card("first", "done", "done", { closedAt: "2026-12-01T17:00:00Z" }), card("undated", "done", "failed"),
];
let reads: string[];
let answer: () => Response | Promise<Response>;
const pane = (over: Partial<React.ComponentProps<typeof BoardPane>> = {}) => <BoardPane overview={OV} period="30" routine={false} repos={[]} {...over} />;
const open = (query = "lane=work&project=p1") => {
  nav.query = query;
  window.history.replaceState(null, "", `/ops/work-mode/board?${query}`);
  return render(pane());
};
const part = (name: string) => screen.findByRole("region", { name });
const jobs = (el: HTMLElement) => within(el).queryAllByRole("button").map((b) => b.textContent);

beforeEach(() => {
  nav.push.mockReset();
  nav.refresh.mockReset();
  reads = [];
  answer = () => Response.json({ cards: ENDED, capped: false });
  vi.stubGlobal("fetch", async (url: string) => { reads.push(url); return answer(); });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a project's timeline on the Board", () => {
  it("says what is finished, happening now and next, with failed and waiting jobs in words", async () => {
    open();
    const summary = await screen.findByRole("list", { name: "Summary of Checkout" });
    expect(screen.getByRole("heading", { level: 2, name: "Checkout" })).toBeTruthy();
    const blocks = [...summary.children].map((li) => li as HTMLElement);
    expect(blocks.map((b) => within(b).getByRole("button").textContent)).toEqual(["Finished2", "Happening now3", "Next3"]);
    expect(blocks[0].textContent).toContain("2 failed");
    expect(blocks[1].textContent).toContain("1 waiting for an answer, 1 in review");
    expect(blocks[2].textContent).toContain("1 waiting for your approval, 1 idea");
    expect(within(blocks[0]).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["<b>Add login</b>", "Job first"]);
    fireEvent.click(within(blocks[2]).getByRole("button"));
    expect(document.activeElement?.textContent).toContain("Next");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("runs in one line from the oldest job to the ideas, with a date and a word per job", async () => {
    open();
    const finished = await part("Finished");
    expect(within(finished).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Date not recorded", "Tue, Dec 1, 2026", "Tue, Dec 15, 2026"]);
    expect(jobs(finished)).toEqual(["FailedJob undated", "FinishedJob firstDec 1, 12:00 PM", "FailedJob brokeDec 15, 10:00 AM", "Finished<b>Add login</b>Dec 15, 12:00 PM"]);
    expect(jobs(await part("Happening now"))).toEqual(["Waiting for an answerJob asksAdded Dec 8, 12:00 PM", "RunningJob buildAdded Dec 10, 12:00 PM", "In reviewJob reviewAdded Dec 10, 12:00 PM"]);
    expect(jobs(await part("Next"))).toEqual(["Waiting for your approvalJob approveAdded Dec 9, 12:00 PM", "PlannedJob readyAdded Dec 10, 12:00 PM", "IdeaJob ideaAdded Dec 10, 12:00 PM"]);
    const icon = (name: RegExp) => screen.getByRole("button", { name }).querySelector("svg")!.innerHTML;
    const icons = [/^Finished ?Job first/, /^Failed ?Job broke/, /^Running/, /^In review/, /^Waiting for an answer/, /^Waiting for your approval/, /^Planned/, /^Idea/].map(icon);
    expect(new Set(icons).size).toBe(icons.length);
    expect(document.body.textContent).not.toMatch(/dead|awaiting|qualifying/i);
  });

  it("reads all time: no Period, no note about the Board's own cut, and a way back to every project", async () => {
    open();
    await part("Finished");
    expect(reads).toEqual(["/api/ops/board/timeline?lane=work&project=p1"]);
    expect(screen.queryByLabelText("Period")).toBeNull();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
    const back = screen.getByRole("link", { name: "All projects" });
    expect(back.getAttribute("href")).toBe("/ops/work-mode/board?lane=work");
    fireEvent.click(screen.getByLabelText("Show routine and cancelled jobs"));
    expect(nav.push).toHaveBeenLastCalledWith("/ops/work-mode/board?lane=work&project=p1&routine=1");
  });

  it("shows the newest 30 ended jobs and the rest on request", async () => {
    answer = () => Response.json({ cards: Array.from({ length: 34 }, (_, i) => card(`n${i}`, "done", "done", { closedAt: `2026-11-${String(34 - i).padStart(2, "0")}T17:00:00Z`.replace(/-3[1-4]T/, "-30T") })), capped: true });
    open();
    const finished = await part("Finished");
    expect(jobs(finished)).toHaveLength(31);
    expect(screen.queryByText("Job n33")).toBeNull();
    fireEvent.click(within(finished).getByRole("button", { name: "Show older jobs (4)" }));
    expect(jobs(finished)).toHaveLength(34);
    expect(jobs(finished)[0]).toContain("Job n33");
    expect(screen.getByText(/Showing the newest 1000 ended jobs/)).toBeTruthy();
  });

  it("reads again after Refresh and with the routine toggle on, keeping the jobs on screen meanwhile", async () => {
    const view = open();
    await part("Finished");
    let arrive = (_: Response) => {};
    answer = () => new Promise<Response>((r) => { arrive = r; });
    view.rerender(pane({ overview: { ...OV }, routine: true }));
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(reads[1]).toBe("/api/ops/board/timeline?lane=work&project=p1&routine=1");
    expect(screen.getByRole("button", { name: /Job first/ })).toBeTruthy();
    arrive(Response.json({ cards: [card("dropped", "done", "cancelled", { closedAt: "2026-12-14T17:00:00Z" })], capped: false }));
    expect((await screen.findByRole("button", { name: /Job dropped/ })).textContent).toContain("Cancelled");
    expect(screen.queryByRole("button", { name: /Job first/ })).toBeNull();
  });

  it("says so while it loads, when nothing is there, and when the hub is too old or away, with a retry", async () => {
    answer = () => Response.json({ error: "The hub needs an update before the timeline works." }, { status: 422 });
    open();
    expect(screen.getByRole("status").textContent).toBe("Loading the timeline…");
    expect((await screen.findByRole("alert")).textContent).toContain("The hub needs an update before the timeline works.");
    expect(screen.getByRole("alert").textContent).not.toContain("Failed:");
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("The hub is unavailable.")).toBeTruthy();
    cleanup();
    answer = () => Response.json({ cards: [], capped: false });
    open("lane=work&project=o%2Fempty");
    expect(await screen.findByText("No jobs of this repo outside a project. A project's jobs are on its own timeline.")).toBeTruthy();
    cleanup();
    nav.query = "lane=work&project=p1";
    render(pane({ overview: { ...OV, cards: [] } }));
    expect(await screen.findByText("No jobs in this project yet.")).toBeTruthy();
  });
});
