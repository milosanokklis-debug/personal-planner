// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardRepo } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { RepoPane } from "@/components/work-mode/repo-pane";

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const job = (id: string, title: string, state: BoardRepo["jobs"][number]["state"], over = {}) => ({ id, title, state, repo: "acme/api", relatedRepos: [], flags: [], openQuestions: 0, lastActivity: ago(1), ...over });
const REPO: BoardRepo = {
  repo: "acme/api", status: "running", openQuestions: 0, lastActivity: null,
  jobs: [job("a", "Building job", "building", { agent: "ui-builder" }), job("b", "Done job", "done", { lastActivity: ago(48) }), job("c", "Draft job", "draft"), job("d", "Dead job", "dead")],
};
const shown = () => ["Building job", "Done job", "Draft job", "Dead job"].filter((t) => screen.queryByText(t));
const setup = () => render(<RepoPane lane="work" repo={REPO} />);
afterEach(cleanup);

describe("RepoPane filters", () => {
  it("shows only live jobs by default and announces the count", () => {
    setup();
    expect(shown()).toEqual(["Building job"]);
    expect(screen.getByText("Showing 1 of 4 jobs").closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
  });
  it("All shows every job", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(shown()).toHaveLength(4);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("State = Done with All shows only done", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "done" } });
    expect(shown()).toEqual(["Done job"]);
  });
  it("Builder narrows to ui-builder", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("Builder"), { target: { value: "ui-builder" } });
    expect(shown()).toEqual(["Building job"]);
  });
  it("Last 24 hours hides a job active 2 days ago", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("Activity"), { target: { value: "24h" } });
    expect(screen.queryByText("Done job")).toBeNull();
  });
  it("Reset restores the defaults", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "failed" } });
    expect(shown()).toEqual(["Dead job"]);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "done" } });
    fireEvent.click(screen.getByRole("button", { name: "Live" }));
    expect(screen.getByText("No jobs match these filters.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show all" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(shown()).toEqual(["Building job"]);
  });
  it("Custom shows From and To date inputs", () => {
    setup();
    fireEvent.change(screen.getByLabelText("Activity"), { target: { value: "custom" } });
    expect(screen.getByLabelText("From")).toBeTruthy();
    expect(screen.getByLabelText("To")).toBeTruthy();
  });
});
