// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSchedule } from "@/lib/ops/project-schedules";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { ProjectSchedules } from "@/components/work-mode/project-schedules";

const row = (over: Partial<ProjectSchedule>): ProjectSchedule => ({
  id: "s1", project_id: "P1", cadence: "daily", at_hhmm: "09:00", weekday: null, title: "Bump deps", prompt: "Bump the deps",
  next_run_at: "2026-12-22T14:00:00Z", ended_at: null, ...over,
});
const DAILY = row({});
const WEEKLY = row({ id: "s2", cadence: "weekly", weekday: "mon", title: "Weekly report", next_run_at: "2026-12-28T14:00:00Z" });
const STOPPED = row({ id: "s3", title: "Old sweep", ended_at: "2026-12-01T00:00:00Z" });
let calls: { url: string; method: string; body: unknown }[] = [];
let answer: (url: string, method: string, body: unknown) => Response;

beforeEach(() => {
  calls = [];
  nav.refresh.mockReset();
  answer = (_url, method, body) => Response.json(method === "POST" ? row({ id: "s9", ...(body as object), next_run_at: "2026-12-22T22:30:00Z" }) : DAILY, { status: method === "POST" ? 201 : 200 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method, body });
    return answer(url, method, body);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const list = () => within(screen.getByRole("list", { name: "Repeating jobs" }));

describe("Repeating jobs panel", () => {
  it("lists active schedules with cadence, time ET, title and next run; stopped ones under a closed Stopped (n)", () => {
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[DAILY, WEEKLY, STOPPED]} />);
    const items = list().getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toMatch(/Daily 09:00 ET/);
    expect(items[0].textContent).toMatch(/Bump deps/);
    expect(items[0].textContent).toMatch(/Next Tue 9:00 AM ET/);
    expect(items[1].textContent).toMatch(/Weekly Mon 09:00 ET/);
    const stopped = screen.getByText("Stopped (1)").closest("details")!;
    expect(stopped.open).toBe(false);
    expect(within(stopped).getByText(/Old sweep/)).toBeTruthy();
  });

  it("the add form shows a weekday only for weekly and POSTs the right body, then shows the new row", async () => {
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[]} />);
    const form = within(screen.getByRole("form", { name: "Add a repeating job" }));
    expect(form.queryByLabelText("Weekday")).toBeNull();
    fireEvent.change(form.getByLabelText("Repeat"), { target: { value: "weekly" } });
    fireEvent.change(form.getByLabelText("Weekday"), { target: { value: "fri" } });
    fireEvent.change(form.getByLabelText("Time (ET)"), { target: { value: "17:30" } });
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Friday sweep" } });
    fireEvent.change(form.getByLabelText("Prompt"), { target: { value: "Close stale issues" } });
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ url: "/api/ops/projects/P1/schedules", method: "POST", body: { cadence: "weekly", weekday: "fri", at_hhmm: "17:30", title: "Friday sweep", prompt: "Close stale issues" } });
    expect(await list().findByText(/Friday sweep/)).toBeTruthy();
    expect(list().getByText(/Weekly Fri 17:30 ET/)).toBeTruthy();
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("AC7: a daily add sends no weekday, and no untouched priority, which an older hub refuses", async () => {
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[]} />);
    const form = within(screen.getByRole("form", { name: "Add a repeating job" }));
    fireEvent.change(form.getByLabelText("Time (ET)"), { target: { value: "08:00" } });
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Morning" } });
    fireEvent.change(form.getByLabelText("Prompt"), { target: { value: "Check CI" } });
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls[0]?.body).toEqual({ cadence: "daily", at_hhmm: "08:00", title: "Morning", prompt: "Check CI" }));
  });

  it("Edit PATCHes only the changed fields", async () => {
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[DAILY]} />);
    fireEvent.click(list().getByRole("button", { name: "Edit Bump deps" }));
    const form = within(screen.getByRole("form", { name: "Edit Bump deps" }));
    fireEvent.change(form.getByLabelText("Time (ET)"), { target: { value: "10:15" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/projects/P1/schedules/s1", method: "PATCH", body: { at_hhmm: "10:15" } }]));
  });

  it("a repeating job sends its chosen priority, and Edit shows and changes it", async () => {
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[row({ priority: 1 })]} />);
    const add = within(screen.getByRole("form", { name: "Add a repeating job" }));
    fireEvent.change(add.getByLabelText("Title"), { target: { value: "Morning" } });
    fireEvent.change(add.getByLabelText("Prompt"), { target: { value: "Check CI" } });
    fireEvent.change(add.getByLabelText("Priority"), { target: { value: "3" } });
    fireEvent.click(add.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls[0]?.body).toMatchObject({ title: "Morning", priority: 3 }));
    fireEvent.click(list().getByRole("button", { name: "Edit Bump deps" }));
    const edit = within(screen.getByRole("form", { name: "Edit Bump deps" }));
    expect((edit.getByLabelText("Priority") as HTMLSelectElement).value).toBe("1");
    fireEvent.change(edit.getByLabelText("Priority"), { target: { value: "0" } });
    fireEvent.click(edit.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls[1]?.body).toEqual({ priority: 0 }));
  });

  it("Stop asks first, then DELETEs", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[DAILY]} />);
    fireEvent.click(list().getByRole("button", { name: "Stop Bump deps" }));
    expect(calls).toEqual([]);
    fireEvent.click(list().getByRole("button", { name: "Stop Bump deps" }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/ops/projects/P1/schedules/s1", method: "DELETE", body: null }]));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("a done or archived project shows no add form", () => {
    render(<ProjectSchedules projectId="P1" closed schedules={[DAILY]} />);
    expect(screen.queryByRole("form", { name: "Add a repeating job" })).toBeNull();
  });

  it("an error shows in a status line", async () => {
    answer = () => Response.json({ error: "bad_state" }, { status: 409 });
    render(<ProjectSchedules projectId="P1" closed={false} schedules={[DAILY]} />);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(list().getByRole("button", { name: "Stop Bump deps" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).not.toBe(""));
  });
});
