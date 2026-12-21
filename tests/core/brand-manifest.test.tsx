// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Brand } from "@/components/shell/brand";
import manifest from "@/app/manifest";

describe("brand and manifest", () => {
  it("the brand link opens work mode", () => {
    render(<Brand />);
    expect(screen.getByRole("link", { name: "Golem Planner" }).getAttribute("href")).toBe("/ops/work-mode");
  });
  it("the manifest starts at the voice page", () => {
    expect(manifest().start_url).toBe("/ops/voice");
  });
});
