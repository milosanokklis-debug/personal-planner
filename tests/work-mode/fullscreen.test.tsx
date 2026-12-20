// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useFullscreen } from "@/components/work-mode/use-fullscreen";

function Panel() {
  const f = useFullscreen("Demo chat", "base", "h-96");
  return (
    <>
      {f.placeholder}
      <section aria-label="demo" className={f.className}>{f.toggle}</section>
    </>
  );
}
afterEach(cleanup);

describe("useFullscreen", () => {
  it("expands on click and collapses on click or Escape", () => {
    render(<Panel />);
    const section = screen.getByRole("region", { name: "demo" });
    expect(section.className).toContain("h-96");
    fireEvent.click(screen.getByRole("button", { name: "Expand Demo chat to fullscreen" }));
    expect(section.className).toContain("fixed");
    expect(document.body.style.overflow).toBe("hidden");
    expect(screen.getByRole("button", { name: /Collapse Demo chat/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(section.className).not.toContain("fixed");
    expect(document.body.style.overflow).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /Expand/ }));
    fireEvent.click(screen.getByRole("button", { name: /Collapse/ }));
    expect(section.className).not.toContain("fixed");
  });

  it("ignores Escape when not fullscreen", () => {
    render(<Panel />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("region", { name: "demo" }).className).not.toContain("fixed");
  });
});
