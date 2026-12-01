// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatusDot } from "@/components/work-mode/bits";

afterEach(cleanup);

describe("StatusDot", () => {
  it("shows a cancelled job with a neutral glyph named cancelled", () => {
    render(<StatusDot state="cancelled" />);
    const dot = screen.getByRole("img", { name: "cancelled" });
    expect(dot.textContent).not.toBe("✕");
    expect(dot.className).not.toContain("text-wm-red");
  });
});
