// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DatePicker } from "@/components/life/date-picker";

afterEach(cleanup);
const r = (ui: React.ReactElement) => render(<div className="lf-root">{ui}</div>);
const day = (n: number) => screen.getByRole("gridcell", { name: String(n) });

describe("DatePicker", () => {
  it("default shows the month grid with the selected day", () => {
    r(<DatePicker value="2026-12-18" />);
    expect(screen.getByText("December 2026")).toBeTruthy();
    expect(screen.getAllByRole("gridcell").filter((c) => c.tagName === "BUTTON")).toHaveLength(31);
    expect(day(18).getAttribute("aria-selected")).toBe("true");
    expect(day(17).getAttribute("aria-selected")).toBe("false");
  });
  it("click calls onChange with the ISO date", () => {
    const onChange = vi.fn();
    r(<DatePicker value="2026-12-18" onChange={onChange} />);
    fireEvent.click(day(25));
    expect(onChange).toHaveBeenCalledWith("2026-12-25");
  });
  it("arrow keys move focus, across month ends too", () => {
    r(<DatePicker value="2026-12-31" />);
    day(31).focus();
    expect(day(31).className).toContain("ring-lf-focus");
    fireEvent.keyDown(day(31), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(day(30));
    fireEvent.keyDown(day(30), { key: "ArrowUp" });
    expect(document.activeElement).toBe(day(23));
    fireEvent.keyDown(day(23), { key: "ArrowRight" });
    expect(document.activeElement).toBe(day(24));
    fireEvent.keyDown(day(24), { key: "ArrowDown" });
    expect(document.activeElement).toBe(day(31));
    fireEvent.keyDown(day(31), { key: "ArrowDown" });
    expect(screen.getByText("January 2027")).toBeTruthy();
    expect(document.activeElement).toBe(day(7));
  });
  it("next and previous month buttons change the month", () => {
    r(<DatePicker value="2026-12-18" />);
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("January 2027")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByText("December 2026")).toBeTruthy();
  });
  it("disabled blocks selection", () => {
    const onChange = vi.fn();
    r(<DatePicker value="2026-12-18" disabled onChange={onChange} />);
    fireEvent.click(day(25));
    expect(onChange).not.toHaveBeenCalled();
    expect((day(25) as HTMLButtonElement).disabled).toBe(true);
  });
  it("loading is busy and blocks selection", () => {
    const onChange = vi.fn();
    const { container } = r(<DatePicker value="2026-12-18" loading onChange={onChange} />);
    expect(container.querySelector("[aria-busy=true]")).toBeTruthy();
    fireEvent.click(day(25));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("empty shows a placeholder and no selection", () => {
    r(<DatePicker month="2026-12" />);
    expect(screen.getByText("Pick a date")).toBeTruthy();
    expect(screen.getByText("December 2026")).toBeTruthy();
    expect(day(1).getAttribute("aria-selected")).toBe("false");
  });
  it("error sets aria-invalid and shows the message", () => {
    const { container } = r(<DatePicker value="2026-12-18" error="Pick a weekday" />);
    expect(container.querySelector("[aria-invalid=true]")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Pick a weekday");
  });
  it("an invalid value falls back to the current month instead of crashing", () => {
    r(<DatePicker value="not-a-date" />);
    expect(screen.getByRole("grid")).toBeTruthy();
  });
});
