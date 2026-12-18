// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QuickAdd } from "@/components/life/quick-add";

afterEach(cleanup);
const r = (ui: React.ReactElement) => render(<div className="lf-root">{ui}</div>);
const input = () => screen.getByRole("textbox") as HTMLInputElement;

describe("QuickAdd", () => {
  it("default: Enter submits trimmed text and clears the input", () => {
    const onSubmit = vi.fn();
    r(<QuickAdd onSubmit={onSubmit} />);
    fireEvent.change(input(), { target: { value: "  Buy milk  " } });
    fireEvent.submit(input().closest("form")!);
    expect(onSubmit).toHaveBeenCalledWith("Buy milk");
    expect(input().value).toBe("");
  });
  it("is focusable with a lf-focus ring class", () => {
    r(<QuickAdd onSubmit={() => {}} />);
    input().focus();
    expect(document.activeElement).toBe(input());
    expect(input().className).toContain("ring-lf-focus");
  });
  it("disabled blocks input and submit", () => {
    const onSubmit = vi.fn();
    r(<QuickAdd onSubmit={onSubmit} disabled />);
    expect(input().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("loading disables submit and sets aria-busy", () => {
    const onSubmit = vi.fn();
    r(<QuickAdd onSubmit={onSubmit} loading />);
    expect(screen.getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
    expect(input().closest("form")!.getAttribute("aria-busy")).toBe("true");
    fireEvent.submit(input().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("empty: blank submit is blocked", () => {
    const onSubmit = vi.fn();
    r(<QuickAdd onSubmit={onSubmit} />);
    expect(input().closest("form")!.getAttribute("data-state")).toBe("empty");
    fireEvent.change(input(), { target: { value: "   " } });
    fireEvent.submit(input().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("error shows the message and aria-invalid", () => {
    r(<QuickAdd onSubmit={() => {}} error="Could not save" />);
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Could not save");
    expect(input().getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  });
});
