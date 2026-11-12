// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MemoryManager, type MemoryItem } from "@/app/(app)/memory/memory-manager";

const mk = (id: string, content: string, over: Partial<MemoryItem> = {}): MemoryItem => ({
  id,
  kind: "preference",
  content,
  pinned: 0,
  source: "user",
  status: "active",
  ...over,
});
const boundaries = { sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: 10 };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  render(
    <MemoryManager
      initialMemories={[
        mk("a", "Plain preference"),
        mk("b", "Pinned preference", { pinned: 1 }),
        mk("c", "No Friday meetings", { kind: "boundary" }),
        mk("d", "Pinned decision", { kind: "decision", pinned: 1 }),
        mk("p", "Prefers mornings for deep work", { status: "proposed", source: "planner" }),
      ]}
      initialBoundaries={boundaries}
    />,
  );
}

describe("memory page (AC-7.1)", () => {
  it("renders sections, groups by kind and puts pinned first", () => {
    setup();
    expect(screen.getByText("Proposed by the planner")).toBeTruthy();
    expect(screen.getByText("Boundaries", { selector: "h3" })).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    const iPinned = items.findIndex((t) => t.includes("Pinned preference"));
    const iPlain = items.findIndex((t) => t.includes("Plain preference"));
    expect(iPinned).toBeGreaterThanOrEqual(0);
    expect(iPinned).toBeLessThan(iPlain);
    expect(screen.getByText("Pinned", { selector: "h3" })).toBeTruthy();
    // pinned items of every kind come before any unpinned item, regardless of kind
    const iPinnedDecision = items.findIndex((t) => t.includes("Pinned decision"));
    const iBoundary = items.findIndex((t) => t.includes("No Friday meetings"));
    expect(iPinnedDecision).toBeLessThan(iBoundary);
    expect(iPinned).toBeLessThan(iBoundary);
  });

  it("edits and saves a memory, moving focus in and back out", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Plain preference" }));
    const input = screen.getByLabelText("Edit memory") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(screen.getByText("16/500")).toBeTruthy();
    fireEvent.change(input, { target: { value: "Changed preference" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Changed preference");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/planner/memories/a");
    expect(JSON.parse(init.body)).toEqual({ content: "Changed preference", kind: "preference" });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit: Changed preference" })),
    );
  });

  it("cancelling delete keeps the memory and refocuses Delete; Escape also closes", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Delete: No Friday meetings" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByText("No Friday meetings")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete: No Friday meetings" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete: No Friday meetings" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete: No Friday meetings" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepting a proposal PATCHes status active and moves it to memories", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Accept proposal/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Accept proposal/ })).toBeNull());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/planner/memories/p");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ status: "active" });
    expect(screen.getByText("Prefers mornings for deep work")).toBeTruthy();
  });

  it("rejecting a proposal removes it", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Reject proposal/ }));
    await waitFor(() => expect(screen.queryByText("Prefers mornings for deep work")).toBeNull());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: "rejected" });
  });

  it("shows an inline error when the API fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "not-proposed" }), { status: 409 }));
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Accept proposal/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already handled/);
  });

  it("toggles pin and deletes after confirm", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Pin: Plain preference" }));
    await waitFor(() => expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ pinned: true }));
    fireEvent.click(screen.getByRole("button", { name: "Delete: No Friday meetings" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("No Friday meetings")).toBeNull());
    expect(fetchMock.mock.calls[1][1].method).toBe("DELETE");
  });

  it("adds a memory and saves boundaries", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ memory: mk("n", "Walk at noon") }), { status: 201 }),
    );
    setup();
    fireEvent.change(screen.getByLabelText("What should the planner remember?"), { target: { value: "Walk at noon" } });
    fireEvent.click(screen.getByRole("button", { name: "Add memory" }));
    await screen.findByText("Walk at noon");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/planner/memories");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ kind: "preference", content: "Walk at noon" });

    fireEvent.change(screen.getByLabelText("Buffer (minutes)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save boundaries" }));
    await screen.findByText("Saved");
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/planner/boundaries");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ ...boundaries, bufferMin: 15 });
  });
});
