// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

afterEach(cleanup);

describe("globals.css tokens (AC-2.1)", () => {
  // jsdom rewrites import.meta.url to a non-file URL, so resolve from the project root (vitest cwd).
  const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
  const tokens: Record<string, string> = {
    canvas: "#0a0d16",
    sidebar: "#10141f",
    surface: "#161b29",
    "surface-2": "#1d2334",
    border: "#232a3c",
    "border-strong": "#2a3145",
    text: "#f4f5f8",
    "text-muted": "#b7bcca",
    "text-subtle": "#7b8296",
    accent: "#a596ff",
    "accent-strong": "#8b7bf7",
    success: "#3ecf8e",
    danger: "#f4685a",
    "cta-bg": "#ffffff",
    "cta-fg": "#1a1a1a",
  };

  it.each(Object.entries(tokens))("defines --%s", (name, value) => {
    expect(css).toContain(`--${name}: ${value};`);
  });

  it.each([
    "canvas", "sidebar", "surface", "surface-2", "border", "border-strong", "text", "muted", "subtle",
    "accent", "accent-strong", "accent-band", "success", "danger", "cta-bg", "cta-fg", "overlay",
    "background", "foreground", "card", "primary", "ring",
  ])("maps --color-%s into @theme", (name) => {
    expect(css).toMatch(new RegExp(`--color-${name}: var\\(--`));
  });

  it("defines band, overlay and blur", () => {
    expect(css).toMatch(/--accent-band: rgb\(165 150 255 \/ 0\.25\)/);
    expect(css).toMatch(/--overlay: rgb\(6 8 14 \/ 0\.6\)/);
    expect(css).toContain("--blur-stat: 3px");
  });

  it("styles body with canvas, text and the --font-sans token", () => {
    const body = css.match(/body\s*{[^}]*}/)?.[0] ?? "";
    expect(body).toContain("var(--canvas)");
    expect(body).toContain("var(--text)");
    expect(body).toContain("font-family: var(--font-sans)");
    expect(css).toMatch(/--font-sans: -apple-system/);
  });

  it("clips horizontal overflow on html and body", () => {
    const html = css.match(/\bhtml\s*{[^}]*}/)?.[0] ?? "";
    const body = css.match(/body\s*{[^}]*}/)?.[0] ?? "";
    expect(html).toContain("overflow-x: clip");
    expect(body).toContain("overflow-x: clip");
  });

  it("disables animation and transition under prefers-reduced-motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*{[\s\S]*animation-duration[\s\S]*transition-duration/);
  });
});

describe("components", () => {
  it("Button cta is a white rounded-full pill with dark text (AC-2.2)", () => {
    render(<Button variant="cta">Add</Button>);
    const cls = screen.getByRole("button", { name: "Add" }).className;
    expect(cls).toContain("rounded-full");
    expect(cls).toContain("bg-cta-bg");
    expect(cls).toContain("text-cta-fg");
  });

  it("Tabs marks the active tab (AC-2.2)", () => {
    render(
      <Tabs defaultValue="monthly">
        <TabsList>
          <TabsTrigger value="weekly">Weekly</TabsTrigger>
          <TabsTrigger value="monthly">Monthly</TabsTrigger>
          <TabsTrigger value="yearly">Yearly</TabsTrigger>
        </TabsList>
        <TabsContent value="monthly">m</TabsContent>
      </Tabs>,
    );
    const active = screen.getByRole("tab", { name: "Monthly" });
    expect(active.getAttribute("aria-selected")).toBe("true");
    expect(active.getAttribute("data-state")).toBe("active");
    expect(screen.getByRole("tab", { name: "Weekly" }).getAttribute("data-state")).toBe("inactive");
  });

  it("Tabs active trigger carries the active fill and text classes", () => {
    render(
      <Tabs defaultValue="monthly">
        <TabsList>
          <TabsTrigger value="monthly">Monthly</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const cls = screen.getByRole("tab", { name: "Monthly" }).className;
    expect(cls).toContain("data-[state=active]:bg-surface-2");
    expect(cls).toContain("text-foreground");
  });

  it("Card stat has surface bg and backdrop-blur-stat (AC-2.3)", () => {
    render(<Card variant="stat">x</Card>);
    const cls = screen.getByText("x").className;
    expect(cls).toContain("bg-surface");
    expect(cls).toContain("backdrop-blur-stat");
  });
});
