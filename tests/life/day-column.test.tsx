// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DayColumn } from "@/components/life/day-column";

afterEach(cleanup);
const r = (ui: React.ReactElement) => render(<div className="lf-root">{ui}</div>);
const events = [{ id: "1", title: "Standup", time: "9:00" }, { id: "2", title: "Lunch", time: "12:00" }];

describe("DayColumn", () => {
  it("default shows header and event chips; select reports the id", () => {
    const onSelectEvent = vi.fn();
    r(<DayColumn label="Mon 12" events={events} onSelectEvent={onSelectEvent} />);
    expect(screen.getByRole("heading", { name: "Mon 12" })).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByText("Lunch"));
    expect(onSelectEvent).toHaveBeenCalledWith("2");
  });
  it("today is highlighted", () => {
    r(<DayColumn label="Mon 12" today events={events} />);
    expect(screen.getByRole("region").getAttribute("data-today")).toBe("true");
    expect(screen.getByRole("heading").className).toContain("text-lf-accent");
  });
  it("chips are focusable with a ring", () => {
    r(<DayColumn label="Mon 12" events={events} />);
    const b = screen.getAllByRole("button")[0];
    b.focus();
    expect(document.activeElement).toBe(b);
    expect(b.className).toContain("ring-lf-focus");
  });
  it("disabled disables chips", () => {
    const onSelectEvent = vi.fn();
    r(<DayColumn label="Mon 12" events={events} disabled onSelectEvent={onSelectEvent} />);
    expect(screen.getByRole("region").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByText("Standup"));
    expect(onSelectEvent).not.toHaveBeenCalled();
  });
  it("loading shows skeletons and aria-busy", () => {
    r(<DayColumn label="Mon 12" loading />);
    expect(screen.getByRole("region").getAttribute("aria-busy")).toBe("true");
    expect(screen.getAllByTestId("skeleton")).toHaveLength(3);
  });
  it("empty says No events", () => {
    r(<DayColumn label="Mon 12" />);
    expect(screen.getByText("No events")).toBeTruthy();
  });
  it("error shows the message and retry calls back", () => {
    const onRetry = vi.fn();
    r(<DayColumn label="Mon 12" error="Failed to load" onRetry={onRetry} />);
    expect(screen.getByRole("region").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("Failed to load");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
