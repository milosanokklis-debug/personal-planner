// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
const completeTaskAction = vi.fn();
vi.mock("@/app/(life)/life/actions", () => ({
  completeTaskAction: (...a: unknown[]) => completeTaskAction(...a),
  addTaskAction: vi.fn(),
  rescheduleTaskAction: vi.fn(),
}));

import { TodayView } from "@/components/life/today-view";
import type { Today } from "@/lib/life/today";

afterEach(() => {
  cleanup();
  refresh.mockClear();
  completeTaskAction.mockReset();
});

const data: Today = {
  today: "2026-02-04",
  agenda: [
    { id: "e1", kind: "event", title: "Holiday", start: "2026-02-04T00:00:00.000Z", end: "2026-02-05T00:00:00.000Z", allDay: true, days: ["2026-02-04"] },
    { id: "s1", kind: "session", title: "Study", start: "2026-02-04T14:00:00.000Z", end: "2026-02-04T15:00:00.000Z", allDay: false, days: ["2026-02-04"] },
  ],
  tasks: [
    { id: "t1", title: "Essay", due: "2026-02-04", priority: 3, done: false },
    { id: "t2", title: "Call mom", due: null, priority: null, done: false },
  ],
};
const root = () => screen.getByRole("region", { name: "Today" });

describe("TodayView states", () => {
  it("loading shows a busy skeleton with a status text", () => {
    render(<TodayView state="loading" tz="UTC" />);
    expect(root().querySelector("[aria-busy='true']")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Loading/);
  });

  it("empty says nothing is on and offers the tasks page", () => {
    render(<TodayView state="empty" tz="UTC" data={{ today: "2026-02-04", agenda: [], tasks: [] }} />);
    expect(screen.getByText("Nothing on today")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a task" }).getAttribute("href")).toBe("/life/tasks");
  });

  it("error shows an alert whose Retry calls onRetry, else refreshes", () => {
    const onRetry = vi.fn();
    render(<TodayView state="error" tz="UTC" onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    render(<TodayView state="error" tz="UTC" />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("success shows agenda chips with times, tasks with checkboxes and an All tasks link", () => {
    render(<TodayView state="success" tz="America/New_York" data={data} />);
    const agenda = screen.getByRole("region", { name: "Agenda" });
    expect(within(agenda).getByText("Holiday")).toBeTruthy();
    expect(within(agenda).getByText("All day")).toBeTruthy();
    expect(within(agenda).getByText("Study")).toBeTruthy();
    expect(within(agenda).getByText(/9:00\sAM/)).toBeTruthy();
    const tasks = screen.getByRole("region", { name: "Top tasks" });
    expect(within(tasks).getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Essay", "Call mom"]);
    expect(screen.getByRole("link", { name: "All tasks" }).getAttribute("href")).toBe("/life/tasks");
  });

  it("success with no events or tasks says so per section", () => {
    render(<TodayView state="success" tz="UTC" data={{ ...data, agenda: [] }} />);
    expect(screen.getByText("No events today")).toBeTruthy();
    cleanup();
    render(<TodayView state="success" tz="UTC" data={{ ...data, tasks: [] }} />);
    expect(screen.getByText("No open tasks")).toBeTruthy();
  });
});

describe("TodayView completing a task", () => {
  it("calls the complete action and checks the row while it runs", async () => {
    let resolve!: (v: unknown) => void;
    completeTaskAction.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<TodayView state="success" tz="UTC" data={data} />);
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Essay" })));
    expect(completeTaskAction).toHaveBeenCalledWith("t1", true);
    expect(screen.getByRole("checkbox", { name: "Essay" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => resolve({ ok: true }));
  });

  it("shows the row error and reverts when the action fails", async () => {
    completeTaskAction.mockResolvedValue({ ok: false, error: "Task not found" });
    render(<TodayView state="success" tz="UTC" data={data} />);
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Essay" })));
    expect(screen.getByRole("checkbox", { name: "Essay" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("alert").textContent).toBe("Task not found");
  });
});
