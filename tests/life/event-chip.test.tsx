// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EventChip } from "@/components/life/event-chip";

afterEach(cleanup);
const r = (ui: React.ReactElement) => render(<div className="lf-root">{ui}</div>);

describe("EventChip", () => {
  it("default shows title and time and fires onSelect", () => {
    const onSelect = vi.fn();
    r(<EventChip title="Standup" time="9:00" onSelect={onSelect} />);
    const b = screen.getByRole("button");
    expect(b.textContent).toContain("Standup");
    expect(b.textContent).toContain("9:00");
    expect(b.getAttribute("data-state")).toBe("default");
    fireEvent.click(b);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it("is focusable with a lf-focus ring class", () => {
    r(<EventChip title="A" />);
    const b = screen.getByRole("button");
    b.focus();
    expect(document.activeElement).toBe(b);
    expect(b.className).toContain("ring-lf-focus");
    expect(b.className).toContain("hover:bg-lf-surface-2");
  });
  it("disabled sets aria-disabled and blocks select", () => {
    const onSelect = vi.fn();
    r(<EventChip title="A" disabled onSelect={onSelect} />);
    const b = screen.getByRole("button");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(b);
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("loading shows a skeleton and aria-busy", () => {
    r(<EventChip title="A" loading />);
    const b = screen.getByRole("button");
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId("skeleton")).toBeTruthy();
  });
  it("empty shows Untitled", () => {
    r(<EventChip />);
    expect(screen.getByText("Untitled")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("data-state")).toBe("empty");
  });
  it("error sets aria-invalid and shows the message", () => {
    r(<EventChip title="A" error="Could not load" />);
    expect(screen.getByRole("button").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Could not load");
  });
});
