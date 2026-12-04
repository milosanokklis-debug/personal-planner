// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollapsiblePanel } from "@/components/work-mode/collapsible-panel";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const panel = () => render(<CollapsiblePanel projectId="p1" id="doc" title="Doc"><p>Body text</p></CollapsiblePanel>);

describe("CollapsiblePanel (step 7)", () => {
  it("opens by default with a real toggle button that controls the body", () => {
    panel();
    const btn = screen.getByRole("button", { name: "Doc" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const body = document.getElementById(btn.getAttribute("aria-controls")!);
    expect(body).not.toBeNull();
    expect(body!.hidden).toBe(false);
    expect(screen.getByRole("region", { name: "Doc" })).toBeTruthy();
  });

  it("reads a stored closed state, and a click opens it and stores open", () => {
    localStorage.setItem("wm-panel:p1:doc", "closed");
    panel();
    const btn = screen.getByRole("button", { name: "Doc" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(btn.getAttribute("aria-controls")!)!.hidden).toBe(true);
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Body text")).toBeTruthy();
    expect(localStorage.getItem("wm-panel:p1:doc")).toBe("open");
    fireEvent.click(btn);
    expect(localStorage.getItem("wm-panel:p1:doc")).toBe("closed");
  });

  it("keeps each project's panels apart", () => {
    localStorage.setItem("wm-panel:p2:doc", "closed");
    panel();
    expect(screen.getByRole("button", { name: "Doc" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("renders open when storage throws, and still folds for this page", () => {
    const blocked = () => { throw new DOMException("The operation is insecure.", "SecurityError"); };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    panel();
    const btn = screen.getByRole("button", { name: "Doc" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
  });
});
