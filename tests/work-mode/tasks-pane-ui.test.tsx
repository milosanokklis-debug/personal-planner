// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Proposal, Task } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/tasks", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { TasksPane } from "@/components/work-mode/tasks-pane";
import { viewOf, type ProposalView } from "@/lib/ops/proposals";
import type { WorkTaskGroup } from "@/lib/ops/tasks";

const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "personal", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});
const FEED = task({ id: "fh", source: "gmail", source_id: "feed-health:gmail", title: "Gmail feed is failing", important: true,
  meta: { feed_health: true, error: "token expired", next_step: "Reconnect Gmail on zeepo" } });
const ESSAY = task({ id: "hw1", source: "canvas", kind: "homework", title: "Essay", url: "https://canvas.test/a/1", due_at: "2026-12-21T15:00:00Z" });
const MAIL = task({ id: "em1", source: "gmail", kind: "email", title: "Reply to Sam" });
const GROUPS: WorkTaskGroup[] = [
  { title: "Needs attention", tasks: [FEED] },
  { title: "Homework", tasks: [ESSAY] },
  { title: "Email", tasks: [MAIL] },
];
const prop = (over: Partial<ProposalView>): ProposalView => ({
  id: "p1", kind: "add", title: "Dinner with Ana", state: "pending", created_at: "2026-12-18T10:00:00Z", created_by: "device:pc",
  start_at: "2026-12-22T23:00:00.000Z", end_at: "2026-12-23T00:00:00.000Z", location: "Cafe Luna", mailbox: "me@school.edu", applicable: true, ...over,
});
const PROPS = [prop({}), prop({ id: "p2", kind: "move", title: "Move standup", start_at: null, end_at: null, location: null, mailbox: null, applicable: false })];

let reqs: { url: string; method: string; body: unknown }[] = [];
let reply: (url: string) => Response;
beforeEach(() => {
  reqs = [];
  nav.refresh.mockClear();
  reply = (url) => (url.includes("/decide") ? Response.json({ id: "p1", applied: "created" }) : Response.json({ id: "x" }));
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    reqs.push({ url: u, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return reply(u);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tasksRegion = () => screen.getByRole("region", { name: "Tasks" });
const invites = () => screen.getByRole("region", { name: "Invites to approve" });

describe("TasksPane", () => {
  it("renders the group headings, rows, feed-health error and next step, and the task link", () => {
    render(<TasksPane groups={GROUPS} proposals={PROPS} />);
    expect(within(tasksRegion()).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Needs attention", "Homework", "Email"]);
    const feed = within(tasksRegion()).getByRole("listitem", { name: "Gmail feed is failing" });
    expect(feed.textContent).toContain("token expired");
    expect(feed.textContent).toContain("Reconnect Gmail on zeepo");
    const essay = within(tasksRegion()).getByRole("listitem", { name: "Essay" });
    const link = within(essay).getByRole("link", { name: /Essay/ });
    expect(link.getAttribute("href")).toBe("https://canvas.test/a/1");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(essay.textContent).toContain("Mon, Dec 21");
    expect(within(tasksRegion()).getByRole("listitem", { name: "Reply to Sam" })).toBeTruthy();
  });

  it("Done sends PATCH {status:done} and removes the row", async () => {
    render(<TasksPane groups={GROUPS} proposals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Done: Essay" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Essay" })).toBeNull());
    expect(reqs).toEqual([{ url: "/api/ops/tasks/hw1", method: "PATCH", body: { status: "done" } }]);
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("Dismiss sends PATCH {status:dropped} and removes the row", async () => {
    render(<TasksPane groups={GROUPS} proposals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: Reply to Sam" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Reply to Sam" })).toBeNull());
    expect(reqs).toEqual([{ url: "/api/ops/tasks/em1", method: "PATCH", body: { status: "dropped" } }]);
  });

  it("a failed PATCH shows an alert and keeps the row", async () => {
    reply = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    render(<TasksPane groups={GROUPS} proposals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Done: Essay" }));
    expect((await within(tasksRegion()).findByRole("alert")).textContent).toContain("Hub unavailable");
    expect(screen.getByRole("listitem", { name: "Essay" })).toBeTruthy();
  });

  it("shows title, time, location, mailbox, and apply by hand when not applicable", () => {
    render(<TasksPane groups={[]} proposals={PROPS} />);
    const dinner = within(invites()).getByRole("listitem", { name: "Dinner with Ana" });
    expect(dinner.textContent).toContain("Tue, Dec 22");
    expect(dinner.textContent).toContain("Cafe Luna");
    expect(dinner.textContent).toContain("me@school.edu");
    expect(dinner.textContent).not.toContain("apply by hand");
    expect(within(invites()).getByRole("listitem", { name: "Move standup" }).textContent).toContain("apply by hand");
  });

  it("Approve POSTs the decision and shows the applied message", async () => {
    render(<TasksPane groups={[]} proposals={PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve: Dinner with Ana" }));
    expect((await within(invites()).findByRole("status")).textContent).toBe("Approved. The event is on the Planner calendar.");
    expect(reqs).toEqual([{ url: "/api/ops/proposals/p1/decide", method: "POST", body: { decision: "approve" } }]);
    expect(within(invites()).queryByRole("listitem", { name: "Dinner with Ana" })).toBeNull();
  });

  it("Reject POSTs the decision and shows Declined.", async () => {
    reply = () => Response.json({ id: "p2", applied: "none" });
    render(<TasksPane groups={[]} proposals={PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject: Move standup" }));
    expect((await within(invites()).findByRole("status")).textContent).toBe("Declined.");
    expect(reqs).toEqual([{ url: "/api/ops/proposals/p2/decide", method: "POST", body: { decision: "reject" } }]);
  });

  it("already_decided shows Already decided elsewhere.", async () => {
    reply = () => Response.json({ error: "already_decided" }, { status: 409 });
    render(<TasksPane groups={[]} proposals={PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve: Dinner with Ana" }));
    expect((await within(invites()).findByRole("alert")).textContent).toBe("Already decided elsewhere.");
    expect(within(invites()).getByRole("listitem", { name: "Dinner with Ana" })).toBeTruthy();
  });

  it("empty lists say so", () => {
    render(<TasksPane groups={[]} proposals={[]} />);
    expect(within(tasksRegion()).getByText("No open tasks.")).toBeTruthy();
    expect(within(invites()).getByText("Nothing waiting for approval.")).toBeTruthy();
  });

  it("a tasks error shows its alert while proposals still render, and the other way round", () => {
    render(<TasksPane groups={[]} tasksError="The hub is unavailable." proposals={PROPS} />);
    expect(within(tasksRegion()).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(tasksRegion()).queryByText("No open tasks.")).toBeNull();
    expect(within(invites()).getByRole("listitem", { name: "Dinner with Ana" })).toBeTruthy();
    cleanup();
    render(<TasksPane groups={GROUPS} proposals={[]} proposalsError="The hub refused the planner." />);
    expect(within(invites()).getByRole("alert").textContent).toBe("The hub refused the planner.");
    expect(within(invites()).queryByText("Nothing waiting for approval.")).toBeNull();
    expect(within(tasksRegion()).getByRole("listitem", { name: "Essay" })).toBeTruthy();
  });
});

describe("viewOf mailbox", () => {
  it("takes detail.mailbox when it is a string, else null", () => {
    const p = (detail: Record<string, unknown>): Proposal => ({ id: "x", kind: "add", title: "X", detail, state: "pending",
      created_at: "2026-12-18T10:00:00Z", created_by: "d", decided_at: null, decided_by: null } as Proposal);
    expect(viewOf(p({ mailbox: "me@school.edu" })).mailbox).toBe("me@school.edu");
    expect(viewOf(p({ mailbox: 3 })).mailbox).toBeNull();
    expect(viewOf(p({})).mailbox).toBeNull();
  });
});
