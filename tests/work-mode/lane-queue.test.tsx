// @vitest-environment jsdom
import type { LaneQueue, QueuedJob } from "@ops-hub/client";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanPane } from "@/components/work-mode/kanban-pane";
import type { KanbanData } from "@/lib/ops/kanban-shape";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const NOW = "2026-12-29T12:00:00.000Z";
const queued = (id: string, o: Partial<QueuedJob> = {}): QueuedJob => ({
  id, title: `Job ${id}`, repo: "acme/api", board_id: "p1", state: "approved", stage: "approved", position: 1, priority: 2, queue_priority: 2, queue_restarted: 0, waiting_since: NOW, ...o,
});
const queue = (jobs: QueuedJob[], total = jobs.length): LaneQueue => ({ lane: "work", total, jobs });
const info = { id: "p1", lane: "work", kind: "project", name: "Billing", mode: "classic", goal: "Every invoice goes through.", state: "active" } as const;
const plan = { id: "drag", lane: "work", repo: null, title: "Job drag", state: "ready", pr_url: null, pr_urls: [], lease_expires_at: null, flags: [], open_questions: 0, priority: 2, board_id: "p1", created_at: NOW, state_since: NOW, project_role: null } as const;
const DATA = {
  board: { board: info, jobs: { ready: [plan] }, log: [] },
  boards: [{ ...info, pm: null, progress: { open: 1, running: 0, done: 0, total: 1 }, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] } }],
  readAt: NOW,
} as unknown as KanbanData;

let answer: () => Response;
let reads: string[];
beforeEach(() => {
  reads = [];
  answer = () => Response.json(queue([]));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ id: "drag", priority: 0 });
    if (!url.includes("/queue")) return new Promise<Response>(() => {});
    reads.push(url);
    return answer();
  });
});

const button = () => screen.getByRole("button", { name: "Queue" });
const panel = () => screen.getByRole("region", { name: "Queue of the work lane" });
const rows = (group: string) => within(within(panel()).getByRole("list", { name: group })).getAllByRole("listitem").map((r) => r.textContent);
async function openQueue() {
  render(<KanbanPane initial={DATA} />);
  await act(async () => { fireEvent.click(button()); });
}

describe("the lane's queue on the Kanban page", () => {
  it("is read only once it is open, for the board's lane", async () => {
    render(<KanbanPane initial={DATA} />);
    expect(reads).toEqual([]);
    await act(async () => { fireEvent.click(button()); });
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(reads).toEqual(["/api/ops/lanes/work/queue"]);
    await act(async () => { fireEvent.click(button()); });
    expect(screen.queryByRole("region", { name: "Queue of the work lane" })).toBeNull();
  });

  it("keeps the hub's order in two groups, each counted from 1", async () => {
    answer = () => Response.json(queue([
      queued("z", { priority: 0, queue_priority: 0 }), queued("q", { state: "qualifying", stage: "qualifying", priority: 1, queue_priority: 1 }),
      queued("old", { priority: 3, queue_priority: 1 }), queued("a", { state: "ready", stage: "ready" }), queued("r", { state: "qualifying", stage: "qualifying" }),
    ]));
    await openQueue();
    expect(rows("Waiting to build").map((r) => r!.match(/^(\d+)(Job [a-z]+)(P\d)/)!.slice(1))).toEqual([["1", "Job z", "P0"], ["2", "Job old", "P3"], ["3", "Job a", "P2"]]);
    expect(rows("Waiting for a Qualifier").map((r) => r!.match(/^(\d+)(Job [a-z]+)/)!.slice(1))).toEqual([["1", "Job q"], ["2", "Job r"]]);
    expect(within(panel()).getByRole("link", { name: "Job old" }).getAttribute("href")).toBe("/ops/work-mode/job/old");
  });

  it("an approved audit is no build, so it has a group of its own", async () => {
    answer = () => Response.json(queue([queued("audit", { stage: "audit" }), queued("build")]));
    await openQueue();
    expect(rows("Waiting to build")).toHaveLength(1);
    expect(rows("Waiting audits")[0]).toContain("Job audit");
  });

  it("says in words why a job is where it is", async () => {
    answer = () => Response.json(queue([
      queued("a", { priority: 3, queue_priority: 1 }), queued("b", { priority: 3, queue_priority: 2 }), queued("c", { queue_restarted: 1 }),
      queued("d", { priority: 3, queue_priority: 1, queue_restarted: 1 }), queued("e"),
    ]));
    await openQueue();
    const reasons = ["P3, up to P1 after 2 days", "P3, up to P2 after 1 day", "Restarted, goes first in P2", "P3, up to P1 after 2 days. Restarted, goes first in P1", "Oldest first in P2"];
    rows("Waiting to build").forEach((r, i) => expect(r!.endsWith(reasons[i]), `${r} | ${reasons[i]}`).toBe(true));
  });

  it("says when the hub lists only the first jobs", async () => {
    answer = () => Response.json(queue([queued("a")], 130));
    await openQueue();
    expect(within(panel()).getByText("The first 1 of 130 waiting jobs.")).toBeTruthy();
  });

  it("an empty queue, a hub failure and an older hub each say so", async () => {
    await openQueue();
    expect(within(panel()).getByText("No job waits in the work lane.")).toBeTruthy();
    cleanup();
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    await openQueue();
    expect(within(panel()).getByRole("alert").textContent).toContain("The hub is unavailable.");
    answer = () => Response.json(queue([queued("back")]));
    await act(async () => { fireEvent.click(within(panel()).getByRole("button", { name: "Retry" })); });
    expect(within(panel()).queryByRole("alert")).toBeNull();
    expect(rows("Waiting to build")[0]).toContain("Job back");
    cleanup();
    answer = () => Response.json({ error: "old_hub" }, { status: 503 });
    await openQueue();
    expect(within(panel()).getByText("The hub needs an update before the queue shows.")).toBeTruthy();
    expect(within(panel()).queryByRole("alert")).toBeNull();
  });

  it("a later failure keeps the list and says so", async () => {
    vi.useFakeTimers();
    answer = () => Response.json(queue([queued("a")]));
    await openQueue();
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(reads).toHaveLength(2);
    expect(within(panel()).getByRole("alert")).toBeTruthy();
    expect(rows("Waiting to build")).toHaveLength(1);
  });

  it("reads again after the owner changed a priority on the board", async () => {
    await openQueue();
    const card = screen.getByRole("link", { name: "Job drag" }).closest("[draggable]")!;
    vi.useFakeTimers();
    await act(async () => { fireEvent.dragStart(card, { dataTransfer: { setData: () => {} } }); await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { fireEvent.drop(document.querySelector('[data-drop-priority="0"]')!); await vi.advanceTimersByTimeAsync(1); });
    expect(reads).toHaveLength(2);
  });
});
