// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalsView } from "@/components/goals/goals-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type Item = { id: string; document_id: string; extraction_id: string; key: string; kind: string; payload: Record<string, unknown>; change: string; status: string; target_kind: null; target_id: null; decided_at: null };
const item = (key: string, payload: Record<string, unknown>, kind = "goal"): Item => ({
  id: `i-${key}`, document_id: "d1", extraction_id: "x1", key, kind, payload, change: "new", status: "pending", target_kind: null, target_id: null, decided_at: null,
});
const goal = item("run", { title: "Run a 10k", goal_kind: "gym", frequency: "3x/week", notes: "Because you logged runs" });
const todo = item("essay", { title: "Submit CS essay", due: "2026-03-20", notes: "Due in Canvas" }, "todo");

const fetchMock = vi.fn();
const load = async () => {
  // Variable specifier: a missing module surfaces as the assertion below, not a transform crash.
  const spec = "@/components/goals/suggestions";
  const mod = (await import(/* @vite-ignore */ spec).catch((e: unknown) => {
    if (/Cannot find (module|package)|Failed to load url|Failed to resolve import|does not exist/i.test(String((e as Error)?.message))) return {};
    throw e;
  })) as { Suggestions?: (p: { items: Item[] }) => React.ReactElement };
  expect(mod.Suggestions, "Suggestions exported from src/components/goals/suggestions.tsx").toBeDefined();
  return mod.Suggestions!;
};
const changed: Item = { ...item("swim", { title: "Swim weekly", goal_kind: "gym" }), change: "changed" };
const card = (title: string) => {
  const el = screen.getByText(title).closest("li,article,section") as HTMLElement | null;
  expect(el, `card for ${title}`).not.toBeNull();
  return within(el!);
};
const ACCEPT = /^accept\b(?!\s*all)/i;
const okJson = (b: unknown = {}) => ({ ok: true, status: 200, json: async () => b });
const posts = () => fetchMock.mock.calls.map(([u, o]) => ({ url: String(u), body: o?.body ? JSON.parse(o.body) : null, method: o?.method }));

beforeEach(() => {
  refresh.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(okJson());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Suggestions", () => {
  it("AC-5.1 shows each item as a card with title, kind, frequency or deadline, and reason", async () => {
    const Suggestions = await load();
    render(<Suggestions items={[goal, todo]} />);
    expect(screen.getByText("Run a 10k")).toBeTruthy();
    expect(screen.getByText(/3x\/week/)).toBeTruthy();
    expect(screen.getByText(/Because you logged runs/)).toBeTruthy();
    expect(screen.getByText(/gym/i)).toBeTruthy();
    expect(screen.getByText("Submit CS essay")).toBeTruthy();
    expect(screen.getByText(/2026-03-20|Mar 20, 2026/)).toBeTruthy();
    expect(screen.getByText(/Due in Canvas/)).toBeTruthy();
  });

  it("AC-5.1 Accept posts an accept decision to the review API and refreshes the router", async () => {
    const Suggestions = await load();
    render(<Suggestions items={[goal, todo]} />);
    fireEvent.click(card("Run a 10k").getByRole("button", { name: ACCEPT }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const p = posts().find((c) => c.url === "/api/documents/d1/review")!;
    expect(p.method).toBe("POST");
    expect(p.body).toEqual({ decisions: [{ itemId: "i-run", action: "accept" }] });
  });

  it("AC-5.2 Edit opens the goal form prefilled; saving posts action edit with the edited payload", async () => {
    const Suggestions = await load();
    render(<Suggestions items={[goal]} />);
    fireEvent.click(card("Run a 10k").getByRole("button", { name: /^edit\b/i }));
    const dialog = await screen.findByRole("dialog");
    const title = within(dialog).getByLabelText(/Title/) as HTMLInputElement;
    expect(title.value).toBe("Run a 10k");
    fireEvent.change(title, { target: { value: "Run a 5k" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save|Accept/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const p = posts().find((c) => c.url === "/api/documents/d1/review")!;
    expect(p.body.decisions).toHaveLength(1);
    expect(p.body.decisions[0]).toMatchObject({ itemId: "i-run", action: "edit", payload: { title: "Run a 5k", goal_kind: "gym" } });
    expect(posts().some((c) => c.url.startsWith("/api/goals"))).toBe(false);
  });

  it("AC-5.3 Reject posts a reject decision and refreshes", async () => {
    const Suggestions = await load();
    render(<Suggestions items={[goal]} />);
    fireEvent.click(card("Run a 10k").getByRole("button", { name: /^reject\b/i }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(posts().find((c) => c.url === "/api/documents/d1/review")!.body).toEqual({ decisions: [{ itemId: "i-run", action: "reject" }] });
  });

  it("AC-5.3 Accept all accepts every pending item, changed ones included", async () => {
    const Suggestions = await load();
    const all = [goal, todo, changed];
    render(<Suggestions items={all} />);
    fireEvent.click(screen.getByRole("button", { name: /Accept all/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const bodies = posts().filter((c) => c.url === "/api/documents/d1/review").map((c) => c.body);
    const accepted = new Set<string>();
    for (const b of bodies) {
      if (b.acceptAllNew) all.filter((i) => i.change === "new").forEach((i) => accepted.add(i.id));
      for (const d of b.decisions ?? []) if (d.action === "accept") accepted.add(d.itemId);
    }
    expect([...accepted].sort()).toEqual(all.map((i) => i.id).sort());
  });

  it("AC-5.5 GoalsView renders suggestions before the tab list", async () => {
    await load();
    const View = GoalsView as unknown as React.ComponentType<{ goals: never[]; suggestions: Item[] }>;
    render(<View goals={[]} suggestions={[goal]} />);
    const title = screen.getByText("Run a 10k");
    const tablist = screen.getByRole("tablist");
    expect(title.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-5.4 empty state shows Nothing to suggest yet and Refresh posts to /api/documents/autofill", async () => {
    const Suggestions = await load();
    render(<Suggestions items={[]} />);
    expect(screen.getByText(/Nothing to suggest yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const p = posts().find((c) => c.url === "/api/documents/autofill")!;
    expect(p.method).toBe("POST");
  });

  it("AC-5.4 Refresh is disabled while loading", async () => {
    const Suggestions = await load();
    let done!: (v: unknown) => void;
    fetchMock.mockReturnValue(new Promise((r) => (done = r)));
    render(<Suggestions items={[]} />);
    const btn = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect((screen.getByRole("button", { name: /Refresh|Refreshing|Loading/ }) as HTMLButtonElement).disabled).toBe(true));
    done(okJson());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("AC-5.4 a non-ok response shows an error message and does not refresh", async () => {
    const Suggestions = await load();
    fetchMock.mockResolvedValue({ ok: false, status: 502, json: async () => ({ error: "autofill failed" }) });
    render(<Suggestions items={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a 429 response shows the just-refreshed message", async () => {
    const Suggestions = await load();
    fetchMock.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    render(<Suggestions items={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Just refreshed/);
    expect(refresh).not.toHaveBeenCalled();
  });
});
