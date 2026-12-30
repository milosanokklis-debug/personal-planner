// @vitest-environment jsdom
import type { BoardOverview } from "@ops-hub/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Loading from "@/app/(work-mode)/ops/work-mode/overview/loading";
import { OverviewPane } from "@/components/work-mode/overview-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { DEFAULT_ZONE, formatIn } from "@/lib/ops/zone";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const NOW = "2026-12-28T12:00:00.000Z";
const NONE = { questions: 0, helpmee: 0, approvals: 0, items: [] };
const board = (id: string, o: Partial<BoardOverview> = {}): BoardOverview => ({
  id, lane: "work", kind: "project", name: `Board ${id}`, mode: "managed", goal: null, state: "active", pm: null, needs_owner: NONE,
  progress: { open: 0, running: 0, done: 0, total: 0 }, ...o,
});
const show = (boards: BoardOverview[]) => render(<OverviewPane initial={{ boards, readAt: NOW }} />);
const card = (name: string) => within(screen.getByRole("article", { name }));

let answer: () => Response | Promise<Response>;
beforeEach(() => {
  answer = () => new Promise(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => answer()));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("OverviewPane", () => {
  it("shows each board of all three lanes once, with its lane, goal, progress, running count and PM activity, and links to it", () => {
    show([
      board("a", { goal: "Invoices go through.", progress: { open: 3, running: 2, done: 4, total: 7, sections: { done: 1, total: 3 } }, pm: { at: "2026-12-28T11:00:00.000Z", actor: "pm", text: "manager: Started the webhooks job." } }),
      board("b", { lane: "personal", mode: "classic" }), board("general-hub", { lane: "hub", kind: "standing", mode: null, state: null }),
    ]);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    const a = card("Board a");
    expect(a.getByRole("link", { name: "Board a" }).getAttribute("href")).toBe("/ops/work-mode/kanban/a");
    for (const t of ["work", "Invoices go through.", "4/7 jobs done", "1/3 sections done", "2 running", "Started the webhooks job.", formatIn(DEFAULT_ZONE, "2026-12-28T11:00:00.000Z", "short")]) expect(a.getByText(t), t).toBeTruthy();
    expect(card("Board b").getByText("personal")).toBeTruthy();
    expect(card("Board b").getByText("No PM activity yet")).toBeTruthy();
    expect(card("Board general-hub").getByText("hub")).toBeTruthy();
  });

  it("lists what needs the owner first, each with a link to its job, and says how many more there are", () => {
    show([board("rest"), board("run", { progress: { open: 1, running: 1, done: 0, total: 1 } }), board("asks", { needs_owner: { questions: 2, helpmee: 1, approvals: 1, items: [
      { job_id: "j1", title: "Pick a provider", kind: "question" }, { job_id: "j2", title: "Dark mode", kind: "approval" }, { job_id: "j3", title: "Deploy", kind: "helpmee" }] } })]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Needs you 1", "Running 1", "Everything else 1"]);
    expect(screen.getAllByRole("article").map((x) => x.getAttribute("aria-labelledby"))).toEqual(["board-asks", "board-run", "board-rest"]);
    const items = card("Board asks").getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Needs your answer: Pick a provider", "Needs your approval: Dark mode", "Needs your help: Deploy", "and 1 more on the board"]);
    expect(within(items[0]).getByRole("link", { name: "Pick a provider" }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
  });

  it("a managed project in planning with sections waits for the owner's approval", () => {
    show([board("p", { state: "planning", progress: { open: 0, running: 0, done: 0, total: 0, sections: { done: 0, total: 2 } } })]);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Needs you 1");
    expect(card("Board p").getByRole("link", { name: "Plan to approve" }).getAttribute("href")).toBe("/ops/work-mode/kanban/p#plan");
  });

  it("says so when there is no board", () => {
    show([]);
    expect(screen.getByText("No boards yet.")).toBeTruthy();
  });

  it("a failed read keeps the last boards, says when they were read, and Try again reads anew", async () => {
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    show([board("a")]);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The hub is unavailable.");
    expect(alert.textContent).toContain(formatIn(DEFAULT_ZONE, NOW, "short"));
    expect(card("Board a")).toBeTruthy();
    answer = () => Response.json({ boards: [board("a"), board("new")], readAt: NOW });
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offline keeps the last boards and says when they were read", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    show([board("a")]);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByRole("alert").textContent).toContain("You are offline.");
    expect(screen.getByRole("alert").textContent).toContain(formatIn(DEFAULT_ZONE, NOW, "short"));
    expect(card("Board a")).toBeTruthy();
  });

  it("the route shows a busy status while it loads", () => {
    render(<Loading />);
    expect(screen.getByRole("status").textContent).toContain("Loading the overview…");
  });
});

describe("the rail", () => {
  it("links to the overview and still to Kanban", () => {
    render(<WorkShell lane="concierge" board={null} activeView="overview"><p>x</p></WorkShell>);
    const link = screen.getAllByRole("link", { name: "Overview" })[0];
    expect(link.getAttribute("href")).toBe("/ops/work-mode/overview");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link", { name: "Kanban" })[0].getAttribute("href")).toBe("/ops/work-mode/kanban");
  });
});
