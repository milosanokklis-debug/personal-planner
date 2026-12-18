// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
const addTaskAction = vi.fn();
const completeTaskAction = vi.fn();
const rescheduleTaskAction = vi.fn();
vi.mock("@/app/(life)/life/actions", () => ({
  addTaskAction: (...a: unknown[]) => addTaskAction(...a),
  completeTaskAction: (...a: unknown[]) => completeTaskAction(...a),
  rescheduleTaskAction: (...a: unknown[]) => rescheduleTaskAction(...a),
}));

import { TasksView } from "@/components/life/tasks-view";
import type { Task } from "@/lib/life/tasks";

afterEach(() => {
  cleanup();
  refresh.mockClear();
  for (const f of [addTaskAction, completeTaskAction, rescheduleTaskAction]) f.mockReset();
});

const today = "2026-02-04";
const tasks: Task[] = [
  { id: "t1", title: "Overdue essay", due: "2026-02-01", priority: 2, done: false },
  { id: "t2", title: "Call mom", due: today, priority: null, done: false },
  { id: "t3", title: "Read book", due: "2026-02-10", priority: null, done: false },
  { id: "t4", title: "Undated chore", due: null, priority: null, done: false },
  { id: "t5", title: "Old done", due: null, priority: null, done: true },
];
const open = () => screen.getByRole("list", { name: "Open tasks" });
const checkbox = (name: string) => screen.getByRole("checkbox", { name });
const pending = <T,>() => {
  let resolve!: (v: T) => void;
  return { promise: new Promise<T>((r) => (resolve = r)), resolve: (v: T) => resolve(v) };
};

describe("TasksView states", () => {
  it("loading shows a busy skeleton with a status text", () => {
    render(<TasksView state="loading" today={today} />);
    expect(screen.getByRole("region", { name: "Tasks" }).querySelector("[aria-busy='true']")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Loading/);
  });

  it("empty says no tasks yet and keeps the add form", () => {
    render(<TasksView state="empty" today={today} tasks={[]} />);
    expect(screen.getByText("No tasks yet")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Add a task" })).toBeTruthy();
  });

  it("error shows an alert whose Retry calls onRetry, else refreshes", () => {
    const onRetry = vi.fn();
    render(<TasksView state="error" today={today} onRetry={onRetry} />);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    render(<TasksView state="error" today={today} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("success lists open tasks in order with due labels and done tasks in a collapsed Done group", () => {
    render(<TasksView state="success" today={today} tasks={tasks} />);
    expect(within(open()).getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual([
      "Overdue essay", "Call mom", "Read book", "Undated chore",
    ]);
    expect(within(open()).getByText("Overdue · Feb 1")).toBeTruthy();
    expect(within(open()).getByText("Today")).toBeTruthy();
    expect(within(open()).getByText("Feb 10")).toBeTruthy();
    const done = screen.getByText("Done (1)").closest("details")!;
    expect(done.open).toBe(false);
    expect(within(done).getByRole("checkbox", { name: "Old done", hidden: true }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("TasksView changes", () => {
  it("QuickAdd calls add with the title and shows the row while it saves", async () => {
    const p = pending<unknown>();
    addTaskAction.mockReturnValue(p.promise);
    render(<TasksView state="success" today={today} tasks={tasks} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a task" }), { target: { value: "Buy milk" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(addTaskAction).toHaveBeenCalledWith({ title: "Buy milk" });
    expect(within(open()).getByRole("checkbox", { name: "Buy milk" })).toBeTruthy();
    await act(async () => p.resolve({ ok: true }));
  });

  it("a failed add shows the error on the form and drops the row", async () => {
    addTaskAction.mockResolvedValue({ ok: false, error: "title must be 1-200 chars" });
    render(<TasksView state="empty" today={today} tasks={[]} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a task" }), { target: { value: "Buy milk" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(screen.queryByRole("checkbox", { name: "Buy milk" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("title must be 1-200 chars");
  });

  it("toggling calls complete; a failure shows the row error and reverts", async () => {
    completeTaskAction.mockResolvedValue({ ok: false, error: "Couldn't save the task. Try again." });
    render(<TasksView state="success" today={today} tasks={tasks} />);
    await act(async () => fireEvent.click(checkbox("Call mom")));
    expect(completeTaskAction).toHaveBeenCalledWith("t2", true);
    expect(checkbox("Call mom").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("alert").textContent).toBe("Couldn't save the task. Try again.");
  });

  it("toggling moves the row to Done while it saves", async () => {
    const p = pending<unknown>();
    completeTaskAction.mockReturnValue(p.promise);
    render(<TasksView state="success" today={today} tasks={tasks} />);
    await act(async () => fireEvent.click(checkbox("Call mom")));
    expect(within(open()).queryByRole("checkbox", { name: "Call mom" })).toBeNull();
    expect(screen.getByText("Done (2)")).toBeTruthy();
    await act(async () => p.resolve({ ok: true }));
  });

  it("the row date picker calls reschedule with the picked day, and Clear date clears it", async () => {
    const p = pending<unknown>();
    rescheduleTaskAction.mockReturnValue(p.promise);
    render(<TasksView state="success" today={today} tasks={tasks} />);
    const trigger = screen.getByRole("button", { name: "Reschedule Call mom" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await act(async () => fireEvent.click(screen.getByRole("gridcell", { name: "5" })));
    expect(rescheduleTaskAction).toHaveBeenCalledWith("t2", "2026-02-05");
    expect(screen.queryByRole("grid")).toBeNull();
    expect(within(open()).getByText("Tomorrow")).toBeTruthy();
    await act(async () => p.resolve({ ok: true }));

    rescheduleTaskAction.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole("button", { name: "Reschedule Read book" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear date" })));
    expect(rescheduleTaskAction).toHaveBeenLastCalledWith("t3", null);
  });
});
