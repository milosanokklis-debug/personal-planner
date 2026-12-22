// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobState } from "@/lib/ops/job-state";
import type { Card, ColumnKey, Overview } from "@/lib/ops/work-mode-overview";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import { BoardPane } from "@/components/work-mode/board-pane";

const card = (id: string, column: ColumnKey, state: JobState, over: Partial<Card> = {}): Card => ({
  id, title: `Job ${id}`, state, column, group: "o/web", repo: "o/web", relatedRepos: [], prUrls: [], createdAt: "2026-12-10T17:00:00Z", closedAt: column === "done" ? "2026-12-15T17:00:00Z" : null, ...over,
});
const OV: Overview = {
  lane: "work", capped: false,
  projects: [{ id: "p1", title: "Checkout", label: "ongoing", shown: true }, { id: "p2", title: "Old site", label: "archived", shown: false }],
  cards: [
    card("idea", "ideas", "draft"), card("planned", "planned", "ready"), card("asks", "planned", "needs_answers", { repo: "o/api", group: "o/api", relatedRepos: ["o/web"] }),
    card("build", "in_progress", "building", { group: "p1" }), card("api", "in_progress", "running", { repo: "o/api", group: "o/api" }), card("rev", "in_review", "review"),
    ...[1, 2, 3, 4, 5, 6].map((n) => card(`d${n}`, "done", "done")), card("gone", "done", "cancelled"),
  ],
};
const show = (query: string) => { nav.query = query; render(<BoardPane overview={OV} period="30" routine={false} repos={[]} />); };
const column = (name: string) => screen.getByRole("region", { name });
const titles = (el: HTMLElement) => within(el).queryAllByRole("link").map((a) => a.textContent).filter((t) => t?.startsWith("Job "));

beforeEach(() => { nav.push.mockReset(); window.history.replaceState(null, "", "/"); });
afterEach(cleanup);

describe("the Board view", () => {
  it("holds each column's jobs with the count in its heading, cards linking to the job", () => {
    show("view=board");
    const heads = ["Ideas", "Planned", "In progress", "In review", "Done"].map((n) => within(column(n)).getByRole("heading", { level: 2 }).textContent);
    expect(heads).toEqual(["Ideas 1", "Planned 2", "In progress 2", "In review 1", "Done 7"]);
    expect(titles(column("Planned"))).toEqual(["Job planned", "Job asks"]);
    expect(within(column("In review")).getByRole("link", { name: "Job rev" }).getAttribute("href")).toBe("/ops/work-mode/job/rev");
    expect(column("Planned").textContent).toContain("needs answers");
    expect(column("In progress").textContent).toContain("Checkout");
    expect(within(column("Done")).getByText("cancelled")).toBeTruthy();
    for (const n of ["Planned", "In progress", "In review", "Done"]) expect(within(column(n)).queryAllByRole("button")).toEqual([]);
  });

  it("shows the chosen column on a phone, with counts in the switch", () => {
    show("view=board");
    const pick = screen.getByLabelText<HTMLSelectElement>("Column");
    expect([...pick.options].map((o) => o.textContent)).toEqual(["Ideas (1)", "Planned (2)", "In progress (2)", "In review (1)", "Done (7)"]);
    const onPhone = () => ["Ideas", "Planned", "In progress", "In review", "Done"].filter((n) => !column(n).className.split(" ").includes("max-lg:hidden"));
    expect(onPhone()).toEqual(["In progress"]);
    fireEvent.change(pick, { target: { value: "ideas" } });
    expect(onPhone()).toEqual(["Ideas"]);
  });

  it("narrows every column to a repo, related repos included", () => {
    show("view=board&project=o%2Fapi");
    expect(["Ideas", "Planned", "In progress", "In review", "Done"].map((n) => titles(column(n)))).toEqual([[], ["Job asks"], ["Job api"], [], []]);
  });
});

describe("the Projects view", () => {
  it("is the default: a card per shown project and repo with counts and at most five latest additions", () => {
    show("");
    expect(screen.getByRole("link", { name: "Projects", current: "page" })).toBeTruthy();
    const cards = screen.getAllByRole("article");
    expect(cards.map((c) => within(c).getByRole("heading", { level: 2 }).textContent)).toEqual(["Checkout", "o/api", "o/web"]);
    const web = screen.getByRole("article", { name: "o/web" });
    expect(web.textContent).toMatch(/6\s*done.*0\s*in progress.*1\s*idea/);
    expect(titles(web)).toEqual(["Job d1", "Job d2", "Job d3", "Job d4", "Job d5"]);
    expect(web.textContent).toContain("Dec 15");
    expect(screen.getByRole("article", { name: "Checkout" }).textContent).toContain("ongoing");
  });

  it("opens the Done view filtered to the card", () => {
    show("lane=work");
    const link = within(screen.getByRole("article", { name: "Checkout" })).getByRole("link", { name: "Checkout" });
    expect(link.getAttribute("href")).toBe("/ops/work-mode/board?lane=work&view=done&project=p1");
  });

  it("follows the project filter", () => {
    show("project=p1");
    expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["Checkout"]);
  });

  it("a repo keeps every card with a job that touches it, counting only those jobs", () => {
    show("project=o%2Fweb");
    expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["Checkout", "o/api", "o/web"]);
    expect(screen.getByRole("article", { name: "Checkout" }).textContent).toMatch(/1\s*in progress/);
    expect(screen.getByRole("article", { name: "o/api" }).textContent).toMatch(/0\s*in progress/);
    cleanup();
    show("project=o%2Fapi");
    expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual(["o/api"]);
  });
});
