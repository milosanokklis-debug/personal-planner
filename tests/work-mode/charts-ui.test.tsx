// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Sparkline, StackedBar } from "@/components/work-mode/charts";

afterEach(cleanup);

const VALUES = [0, 1, 2, 1, 0, 3, 4, 2, 2, 1, 5, 3, 2, 7];

// AC step 2: chart primitives.
describe("Sparkline", () => {
  it("is an svg image whose label names the figure and lists the last value, with one lit point (today)", () => {
    const { container } = render(<Sparkline label="Open jobs" values={VALUES} />);
    const svg = screen.getByRole("img", { name: /Open jobs/ });
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("aria-label")).toMatch(/today 7/);
    expect(container.querySelectorAll("[data-today]")).toHaveLength(1);
    expect(container.querySelector("path")?.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  });

  it.each([["all zero", Array(14).fill(0)], ["empty", []], ["one value", [3]]])("%s renders a flat line without NaN", (_, values) => {
    const { container } = render(<Sparkline label="Done" values={values as number[]} />);
    const d = container.querySelector("path")?.getAttribute("d") ?? "";
    expect(d).not.toMatch(/NaN|Infinity/);
    expect(d.length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: /Done/ })).toBeTruthy();
  });

  it("gaps (null) never put NaN in the path", () => {
    const { container } = render(<Sparkline label="Pass rate" values={[null, null, 0.5, null, 1]} />);
    expect(container.querySelector("path")?.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  });
});

describe("StackedBar", () => {
  it("states every part with its count in the label and a legend in words", () => {
    render(<StackedBar label="Jobs by state" parts={[{ key: "building", label: "building", count: 3, tone: "green" }, { key: "review", label: "review", count: 1, tone: "blue" }]} />);
    const img = screen.getByRole("img", { name: /Jobs by state/ });
    expect(img.getAttribute("aria-label")).toMatch(/building 3/);
    expect(img.getAttribute("aria-label")).toMatch(/review 1/);
    expect(screen.getByText("building")).toBeTruthy();
  });
});
