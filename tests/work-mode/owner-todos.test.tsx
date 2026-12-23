// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChecksData, TodoView } from "@/lib/ops/checks";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/checks", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
import { ChecksPane } from "@/components/work-mode/checks-pane";
import { WorkShell } from "@/components/work-mode/shell";

const item = (id: string, over: Partial<TodoView> = {}): TodoView => ({
  id, jobId: `job-${id}`, jobTitle: `Job ${id}`, title: `Turn on ${id}`, steps: "1. Open https://example.test/settings.\n2. Turn it on <b>now</b>", blocks: `${id} mails are not sent`, state: "open", closedAt: null, ...over,
});
const data = (todos: TodoView[]): ChecksData => ({ off: false, groups: { waiting: [], checking: [], problems: [], waits_owner: [], cannot_verify: [], confirmed: [] }, todos });

let posts: string[];
let answer: (path: string) => Response | Promise<Response>;
let polled: ChecksData;
beforeEach(() => {
  posts = [];
  nav.refresh.mockReset();
  answer = (path) => Response.json({ state: path.endsWith("/done") ? "done" : "dismissed", closedAt: "2026-12-18T17:00:00.000Z" });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(polled);
    posts.push(u);
    return answer(u);
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const pane = (todos: TodoView[]) => <ChecksPane lane="work" initial={data(todos)} initialError={null} />;
const show = (...todos: TodoView[]) => { polled = data(todos); return render(pane(todos)); };
const section = () => within(screen.getByRole("region", { name: "Owner to-do" }));
const openTitles = () => within(section().getByRole("list", { name: "Open steps" })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const press = (name: string) => fireEvent.click(section().getByRole("button", { name }));

describe("the owner to-do section", () => {
  it("stands above the groups; an open item has its steps, what does not work until then, and its job", () => {
    show(item("alerts"));
    const li = within(section().getByRole("heading", { level: 3, name: "Turn on alerts" }).closest("li")!);
    expect(li.getByText("alerts mails are not sent")).toBeTruthy();
    expect(li.getByRole("link", { name: "Job alerts" }).getAttribute("href")).toBe("/ops/work-mode/job/job-alerts");
    const steps = li.getByText(/2\. Turn it on <b>now<\/b>/);
    expect(steps.textContent).toMatch(/^1\. Open https:\/\/example\.test\/settings.*\.\n2\. Turn it on/);
    expect(li.getByRole("link", { name: /example\.test/ }).getAttribute("href")).toBe("https://example.test/settings");
    expect(document.getElementById("todo-alerts")).toBeTruthy();
    const here = screen.getByRole("region", { name: "Owner to-do" });
    expect(here.compareDocumentPosition(screen.getByText("No finished job is waiting for a check.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a tick sends one request, takes the item away, and says the job is tested again", async () => {
    let done = () => {};
    const ok = answer;
    answer = (p) => new Promise<Response>((r) => { done = () => r(ok(p) as Response); });
    show(item("a"), item("b"));
    press("Done: Turn on a");
    expect(openTitles()).toEqual(["Turn on b"]);
    expect(document.activeElement).toBe(section().getByRole("status"));
    await act(async () => done());
    expect(posts).toEqual(["/api/ops/owner-todos/a/done"]);
    expect(section().getByRole("status").textContent).toBe("“Turn on a” is done. The Taskmaster tests the job again.");
    expect(openTitles()).toEqual(["Turn on b"]);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it("dismiss asks first and says what becomes of the job", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    show(item("a"));
    press("Dismiss: Turn on a");
    expect(confirm.mock.calls[0][0]).toMatch(/Turn on a.*cannot verify/);
    expect(posts).toEqual([]);
    expect(openTitles()).toEqual(["Turn on a"]);
    confirm.mockReturnValue(true);
    press("Dismiss: Turn on a");
    await waitFor(() => expect(section().getByRole("status").textContent).toBe("“Turn on a” is dismissed. The job's result is now “cannot verify”."));
    expect(posts).toEqual(["/api/ops/owner-todos/a/dismiss"]);
    expect(section().getByText("Nothing for you to do.")).toBeTruthy();
  });

  it.each([["Done", "done"], ["Dismiss", "dismiss"]])("a failed %s puts the item back and says so", async (button, path) => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    show(item("a"), item("b"));
    press(`${button}: Turn on a`);
    expect((await section().findByRole("alert")).textContent).toBe("“Turn on a” was not saved. The hub is unavailable.");
    expect(posts).toEqual([`/api/ops/owner-todos/a/${path}`]);
    expect(openTitles()).toEqual(["Turn on a", "Turn on b"]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("closed items stand in their own list; a dismissed one can still be ticked, a done one not", async () => {
    show(item("a", { state: "done", closedAt: "2026-12-17T17:00:00.000Z" }), item("b", { state: "dismissed", closedAt: "2026-12-17T17:00:00.000Z" }));
    expect(section().getByText("Nothing for you to do.")).toBeTruthy();
    const closed = within(section().getByRole("list", { name: "Closed steps" }));
    expect(closed.getAllByRole("listitem").map((l) => l.textContent)).toEqual([expect.stringMatching(/Turn on a.*done.*Dec 17/), expect.stringMatching(/Turn on b.*dismissed.*Dec 17/)]);
    expect(closed.queryByRole("button", { name: "Done: Turn on a" })).toBeNull();
    fireEvent.click(closed.getByRole("button", { name: "Done: Turn on b" }));
    await waitFor(() => expect(section().getByRole("status").textContent).toContain("“Turn on b” is done."));
    expect(posts).toEqual(["/api/ops/owner-todos/b/done"]);
    expect(within(section().getByRole("list", { name: "Closed steps" })).getAllByRole("listitem")[1].textContent).toMatch(/done/);
  });

  it("a read that began before the tick does not bring the item back; the next render from the server is taken", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { rerender } = show(item("a"));
    let late = () => {};
    const stale = polled;
    const post = fetch;
    vi.stubGlobal("fetch", vi.fn((u: string, init?: RequestInit) => (init?.method === "POST" ? post(u, init) : new Promise<Response>((r) => { late = () => r(Response.json(stale)); }))));
    await act(() => vi.advanceTimersByTimeAsync(120_500));
    press("Done: Turn on a");
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    await act(async () => late());
    expect(section().getByText("Nothing for you to do.")).toBeTruthy();
    rerender(pane([item("new")]));
    expect(openTitles()).toEqual(["Turn on new"]);
  });
});

describe("the count on the Checks item", () => {
  const rail = (openTodos: number | null) => {
    render(<WorkShell lane="work" board={null} marks={{ nav: true, checked: [], openTodos }}>{null}</WorkShell>);
    return screen.getAllByRole("link", { name: /^Checks/ })[0].textContent;
  };
  it.each([[2, "Checks2 open steps for you"], [1, "Checks1 open step for you"], [0, "Checks"], [null, "Checks"]])("%s open: %s", (n, text) => {
    expect(rail(n)).toBe(text);
  });
});
