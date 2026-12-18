// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskRow } from "@/components/life/task-row";

afterEach(cleanup);
const r = (ui: React.ReactElement) => render(<div className="lf-root">{ui}</div>);

describe("TaskRow", () => {
  it("default shows the title unchecked", () => {
    r(<TaskRow title="Write report" />);
    const c = screen.getByRole("checkbox");
    expect(c.textContent).toContain("Write report");
    expect(c.getAttribute("aria-checked")).toBe("false");
  });
  it("toggle fires callback with the new value; done is aria-checked", () => {
    const onToggle = vi.fn();
    const { rerender } = r(<TaskRow title="T" onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggle).toHaveBeenCalledWith(true);
    rerender(<div className="lf-root"><TaskRow title="T" done onToggle={onToggle} /></div>);
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggle).toHaveBeenLastCalledWith(false);
  });
  it("is focusable with a lf-focus ring class", () => {
    r(<TaskRow title="T" />);
    const c = screen.getByRole("checkbox");
    c.focus();
    expect(document.activeElement).toBe(c);
    expect(c.className).toContain("ring-lf-focus");
  });
  it("disabled blocks toggle", () => {
    const onToggle = vi.fn();
    r(<TaskRow title="T" disabled onToggle={onToggle} />);
    const c = screen.getByRole("checkbox");
    expect(c.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(c);
    expect(onToggle).not.toHaveBeenCalled();
  });
  it("loading is busy, shows a skeleton and blocks toggle", () => {
    const onToggle = vi.fn();
    r(<TaskRow title="T" loading onToggle={onToggle} />);
    const c = screen.getByRole("checkbox");
    expect(c.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId("skeleton")).toBeTruthy();
    fireEvent.click(c);
    expect(onToggle).not.toHaveBeenCalled();
  });
  it("empty renders the nothing-to-do message", () => {
    r(<TaskRow />);
    expect(screen.getByText("Nothing to do")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
  it("error sets aria-invalid and shows the message", () => {
    r(<TaskRow title="T" error="Save failed" />);
    expect(screen.getByRole("checkbox").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Save failed");
  });
});
