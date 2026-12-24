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

  it("lifts an outer width cap only while expanded", () => {
    render(<Panel />);
    const section = screen.getByRole("region", { name: "demo" });
    fireEvent.click(screen.getByRole("button", { name: /Expand/ }));
    expect(section.className).toContain("max-w-none!");
    fireEvent.click(screen.getByRole("button", { name: /Collapse/ }));
    expect(section.className).not.toContain("max-w-none!");
  });

  it("stops an animating ancestor while open and restores it", () => {
    render(<div data-testid="anim" style={{ animationName: "wm-enter" }}><Panel /></div>);
    const anim = screen.getByTestId("anim");
    fireEvent.click(screen.getByRole("button", { name: /Expand/ }));
    expect(anim.style.animationName).toBe("none");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(anim.style.animationName).toBe("wm-enter");
  });

  it("leaves Escape to dictation when something already handled it", () => {
    render(<Panel />);
    fireEvent.click(screen.getByRole("button", { name: /Expand/ }));
    const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    e.preventDefault();
    document.dispatchEvent(e);
    expect(screen.getByRole("region", { name: "demo" }).className).toContain("fixed");
  });

  it("ignores Escape when not fullscreen", () => {
    render(<Panel />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("region", { name: "demo" }).className).not.toContain("fixed");
  });
});
