// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardJob, LaneBoard } from "@/lib/ops/work-mode-board";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { WorkShell } from "@/components/work-mode/shell";

const job = (id: string, title: string, state: BoardJob["state"]): BoardJob => ({
  id, title, state, flags: [], openQuestions: 0, lastActivity: "2026-11-29T12:00:00Z", repo: "acme/api", relatedRepos: ["acme/web"],
});
const board = (jobs: BoardJob[]): LaneBoard => ({ lane: "work", repos: [{ repo: "acme/api", status: "running", openQuestions: 0, lastActivity: null, jobs }], projects: [] });
const shell = (b: LaneBoard | null, view: "projects" | "jobs") => render(<WorkShell lane="work" board={b} sidebarView={view}><p>page</p></WorkShell>);
afterEach(cleanup);

describe("sidebar Projects / Jobs switch", () => {
  it("Jobs lists open jobs only and remembers the choice", () => {
    shell(board([job("a", "Building job", "building"), job("b", "Done job", "done")]), "projects");
    const btn = screen.getAllByRole("button", { name: "Jobs" })[0];
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    const nav = within(screen.getAllByRole("navigation", { name: "Live jobs" })[0]);
    expect(nav.getByText("Building job")).toBeTruthy();
    expect(nav.getByText("api +1")).toBeTruthy();
    expect(nav.queryByText("Done job")).toBeNull();
    expect(document.cookie).toContain("wm_sidebar=jobs");
  });
  it("shows an empty text", () => {
    shell(board([job("b", "Done job", "done")]), "jobs");
    expect(screen.getByText("No live jobs right now.")).toBeTruthy();
  });

  it("step 4: a long live job title wraps instead of being cut", () => {
    const title = "Move every invoice, credit note and refund to the new billing provider, with webhooks, retries and a usage page" + "x".repeat(10);
    expect(title).toHaveLength(120);
    shell(board([job("a", title, "building")]), "jobs");
    const span = document.querySelector(`aside span[title="${title}"]`) as HTMLElement;
    expect(span.className).not.toMatch(/\btruncate\b/);
    expect(span.className).toMatch(/break-words|\[overflow-wrap:anywhere\]/);
  });
});
