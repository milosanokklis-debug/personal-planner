// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const load = (m: string) => import(/* @vite-ignore */ `${process.cwd()}/src/components/documents/${m}.tsx`);
let fetchMock: ReturnType<typeof vi.fn>;

const item = (over: Record<string, unknown>) => ({
  id: "i1", extraction_id: "x1", document_id: "d1", key: "k-i1", kind: "goal", change: "new", status: "pending",
  payload: { title: "Run a marathon" }, target_kind: null, target_id: null, decided_at: null, ...over,
});
const review = (items: unknown[]) => ({
  document: { id: "d1", title: "Plan" },
  extraction: { id: "x1", document_id: "d1", status: "ready", error: null },
  items,
});

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mountPanel(items: unknown[], waitFor_: string) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(review(items)), { status: 200 }));
  const { ReviewPanel } = await load("review-panel");
  render(<ReviewPanel documentId="d1" />);
  await screen.findByText(waitFor_);
}
const row = (t: string) => screen.getByText(t).closest("li") as HTMLElement;
const struck = (el: HTMLElement) => !!el.closest("del, s") || /line-through/.test(el.className) || /line-through/.test(el.parentElement?.className ?? "");

describe("review panel diff", () => {
  it("AC-D2 changed todo shows struck-through 'was <old title>' and the new title", async () => {
    await mountPanel(
      [item({ id: "t", kind: "todo", change: "changed", payload: { title: "New title" }, previous: { title: "Old title" } })],
      "New title",
    );
    const old = within(row("New title")).getByText(/was\s+Old title/);
    expect(struck(old)).toBe(true);
  });

  it("AC-D2 changed todo shows old and new due date", async () => {
    await mountPanel(
      [item({ id: "t", kind: "todo", change: "changed", payload: { title: "Essay", due: "2026-03-09" }, previous: { title: "Essay", due: "2026-03-01" } })],
      "Essay",
    );
    const r = row("Essay");
    expect(struck(within(r).getByText(/was\s+.*2026-03-01/))).toBe(true);
    expect(within(r).getByText(/2026-03-09/)).toBeTruthy();
  });

  it("AC-D2 changed scholarship shows old deadline, amount and milestones", async () => {
    await mountPanel(
      [item({
        id: "s", kind: "scholarship", change: "changed",
        payload: { title: "Rhodes", deadline: "2026-06-01", amount: "$6000", milestones: [{ title: "Draft", due: "2026-05-01" }] },
        previous: { title: "Rhodes", deadline: "2026-05-01", amount: "$5000", milestones: [{ title: "Draft", due: "2026-04-01" }] },
      })],
      "Rhodes",
    );
    const r = row("Rhodes");
    expect(within(r).getByText(/was\s+.*2026-05-01/)).toBeTruthy();
    expect(within(r).getByText(/was\s+.*\$5000/)).toBeTruthy();
    expect(within(r).getByText(/was\s+.*2026-04-01/)).toBeTruthy();
    expect(within(r).getByText(/\$6000/)).toBeTruthy();
  });

  it("AC-D2 changed commitment shows old frequency", async () => {
    await mountPanel(
      [item({ id: "c", kind: "commitment", change: "changed", payload: { title: "Gym", frequency: "weekly", duration_min: 30 }, previous: { title: "Gym", frequency: "daily", duration_min: 30 } })],
      "Gym",
    );
    expect(within(row("Gym")).getByText(/was\s+.*daily/)).toBeTruthy();
  });

  it("AC-D2 changed goal shows old notes", async () => {
    await mountPanel(
      [item({ id: "g", change: "changed", payload: { title: "Read", notes: "ten pages" }, previous: { title: "Read", notes: "five pages" } })],
      "Read",
    );
    expect(within(row("Read")).getByText(/was\s+.*five pages/)).toBeTruthy();
  });

  it("AC-D2 unchanged fields show no 'was' text", async () => {
    await mountPanel(
      [item({ id: "t", kind: "todo", change: "changed", payload: { title: "Same", due: "2026-03-09" }, previous: { title: "Same", due: "2026-03-01" } })],
      "Same",
    );
    const r = row("Same");
    expect(within(r).getByText(/was\s+.*2026-03-01/)).toBeTruthy();
    expect(within(r).queryAllByText(/was\s+Same/)).toHaveLength(0);
  });

  it("AC-D3 removed item says 'No longer in the document' and offers Remove from planner", async () => {
    await mountPanel([item({ id: "r", kind: "todo", change: "removed", payload: { title: "Call" } })], "Call");
    const r = row("Call");
    expect(within(r).getByText("No longer in the document")).toBeTruthy();
    expect(within(r).getByRole("button", { name: "Remove from planner" })).toBeTruthy();
    expect(within(r).queryByRole("button", { name: /^Accept$/ })).toBeNull();
  });
});
