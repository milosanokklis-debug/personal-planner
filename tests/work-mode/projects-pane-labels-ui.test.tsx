// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { WorkShell } from "@/components/work-mode/shell";

const summary = (id: string, title: string, label: string | null): ProjectSummary => ({
  id, lane: "work", title, state: "active", drive: "plan", label, doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0,
  sections: { total: 1, done: 0, failed: 0, active: 0, ready: 1, blocked: 0, skipped: 0 },
});
const DATA = {
  lane: "work" as const,
  projects: [summary("p-paused", "Billing", "paused"), summary("p-arch", "Old site", "archived"), summary("p-none", "Search", null)],
  cap: 50,
  share: { pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%", until: null },
  subjobs: {}, next: {}, running: {},
};
let calls: { url: string; method: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  calls = [];
  nav.refresh.mockReset();
  document.cookie = "wm-project-labels=; path=/; max-age=0";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : {} });
    return Response.json({ id: "p-paused", label: "done" });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const list = () => screen.getByRole("list", { name: "Projects in the work lane" });
const titles = () => within(list()).queryAllByRole("link").map((a) => a.textContent ?? "").filter((t) => /Billing|Old site|Search/.test(t)).map((t) => t.match(/Billing|Old site|Search/)![0]);

describe("project labels on the Projects view (step 6)", () => {
  it("(a) a card with label paused shows a paused chip, and the picker is not inside the card link", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    const link = within(list()).getByRole("link", { name: /Billing/ });
    expect(within(link).getByText("paused", { selector: "[data-slot=status-chip] span" })).toBeTruthy();
    const picker = screen.getByRole("combobox", { name: "Label of Billing" });
    expect(link.contains(picker)).toBe(false);
    expect((picker as HTMLSelectElement).value).toBe("paused");
  });

  it("(b) choosing done in the picker PATCHes the project's label and refreshes the router", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Label of Billing" }), { target: { value: "done" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(calls).toEqual([{ url: "/api/ops/projects/p-paused", method: "PATCH", body: { label: "done" } }]);
  });

  it("(b) No label clears it, and a refused label shows the error without a refresh", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Label of Billing" }), { target: { value: "" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(calls[0].body).toEqual({ label: null });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "label must be 1-24 of a-z, 0-9, space or -" }, { status: 400 })));
    vi.spyOn(window, "prompt").mockReturnValue("Bad!");
    fireEvent.change(screen.getByRole("combobox", { name: "Label of Search" }), { target: { value: "*custom" } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/label must be/);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it("a custom label comes from a prompt; a cancelled prompt sends nothing", async () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    const prompt = vi.spyOn(window, "prompt").mockReturnValueOnce(null).mockReturnValueOnce("Client Work");
    const picker = screen.getByRole("combobox", { name: "Label of Search" });
    fireEvent.change(picker, { target: { value: "*custom" } });
    expect(calls).toEqual([]);
    fireEvent.change(picker, { target: { value: "*custom" } });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ label: "Client Work" });
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it("(c) archived is hidden by default; ticking it writes the cookie, shows the project and refreshes the sidebar", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    expect(titles()).toEqual(["Billing", "Search"]);
    const filter = screen.getByRole("group", { name: "Filter by label" });
    expect((within(filter).getByRole("checkbox", { name: "archived" }) as HTMLInputElement).checked).toBe(false);
    expect((within(filter).getByRole("checkbox", { name: "No label" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(filter).getByRole("checkbox", { name: "archived" }));
    expect(titles()).toEqual(["Billing", "Old site", "Search"]);
    const saved = document.cookie.split("; ").find((c) => c.startsWith("wm-project-labels="))!;
    expect(JSON.parse(decodeURIComponent(saved.split("=")[1])).sort()).toEqual(["", "archived", "done", "ongoing", "paused"]);
    expect(nav.refresh).toHaveBeenCalled();
    fireEvent.click(within(filter).getByRole("checkbox", { name: "No label" }));
    expect(titles()).toEqual(["Billing", "Old site"]);
  });

  it("(c) unticking a label leaves it out of the cookie's chosen labels", () => {
    render(<ProjectsPane initial={DATA} labels={null} />);
    fireEvent.click(within(screen.getByRole("group", { name: "Filter by label" })).getByRole("checkbox", { name: "paused" }));
    const saved = document.cookie.split("; ").find((c) => c.startsWith("wm-project-labels="))!;
    expect(JSON.parse(decodeURIComponent(saved.split("=")[1]))).toEqual(["ongoing", "done", ""]);
    expect(titles()).toEqual(["Search"]);
  });

  it("(c) the remembered filter is used on the first render, and an all-hidden list says so", () => {
    render(<ProjectsPane initial={DATA} labels={["archived"]} />);
    expect(titles()).toEqual(["Old site"]);
    cleanup();
    render(<ProjectsPane initial={DATA} labels={[]} />);
    expect(screen.getByText("No projects with the chosen labels.")).toBeTruthy();
  });

  it("any project kind: a workspace card shows its label chip and its own picker beside the link, and the filter applies to it", async () => {
    const trip = { ...summary("ws-trip", "Trip research", "paused"), kind: "workspace" as const };
    render(<ProjectsPane initial={{ ...DATA, projects: [...DATA.projects, trip] }} labels={null} />);
    const card = screen.getByRole("list", { name: "Workspaces in the work lane" });
    const link = within(card).getByRole("link", { name: /Trip research/ });
    expect(within(link).getByText("paused", { selector: "[data-slot=status-chip] span" })).toBeTruthy();
    const picker = within(card).getByRole("combobox", { name: "Label of Trip research" });
    expect(link.contains(picker)).toBe(false);
    fireEvent.change(picker, { target: { value: "done" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(calls).toEqual([{ url: "/api/ops/projects/ws-trip", method: "PATCH", body: { label: "done" } }]);
    fireEvent.click(within(screen.getByRole("group", { name: "Filter by label" })).getByRole("checkbox", { name: "paused" }));
    expect(within(card).queryByRole("link", { name: /Trip research/ })).toBeNull();
  });

  it("the sidebar shows each project's label chip", () => {
    const board = { lane: "work" as const, repos: [], projects: [{ id: "p-paused", title: "Billing", state: "active" as const, drive: "plan" as const, label: "paused", done: 0, total: 1, unit: "sections" as const }] };
    render(<WorkShell lane="work" board={board} sidebarView="projects"><p>main</p></WorkShell>);
    const item = screen.getAllByRole("link", { name: /Billing/ })[0];
    expect(within(item).getByText("paused", { selector: "[data-slot=status-chip] span" })).toBeTruthy();
  });
});
