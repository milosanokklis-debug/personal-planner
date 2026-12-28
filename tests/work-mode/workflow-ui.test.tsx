// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// useSearchParams follows history.replaceState, as Next's does.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  const replaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args) => { replaceState(...args); listeners.forEach((l) => l()); };
  const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
  return {
    usePathname: () => "/ops/work-mode/workflow", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
const auth = vi.hoisted(() => ({ requireUser: vi.fn(async () => ({ id: "owner", email: "x@x.test", name: null, picture: null })) }));
vi.mock("@/lib/auth/session", () => auth);

import WorkflowPage from "@/app/(work-mode)/ops/work-mode/workflow/page";
import { WorkflowPane } from "@/components/work-mode/workflow-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { loadWorkflow, type ViewId, type WorkflowView } from "@/lib/ops/workflow";

const FILE = readFileSync(join(process.cwd(), "tests/fixtures/workflow.json"), "utf8");
const RAW = "https://raw.githubusercontent.com/";
let views: WorkflowView[];
let urls: string[];

beforeEach(async () => {
  urls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(String(u));
    return new Response(FILE);
  }));
  views = (await loadWorkflow())!;
  urls = [];
  window.history.replaceState(null, "", "/ops/work-mode/workflow");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (view: ViewId, data: WorkflowView[] | null = views) => {
  window.history.replaceState(null, "", view === "today" ? "/ops/work-mode/workflow" : `/ops/work-mode/workflow?view=${view}`);
  return render(<WorkflowPane views={data} />);
};
const diagram = () => screen.getByRole("group", { name: "Diagram" });
const words = () => screen.getByRole("region", { name: "The same in words" });
const card = (name: string) => within(diagram()).getByText(name).closest("li")!;

describe("WorkflowPane", () => {
  it("shows today first and switches to the managed view, kept in the URL", () => {
    open("today");
    expect(screen.getByRole("tab", { name: "Today" }).getAttribute("aria-selected")).toBe("true");
    for (const s of views[0].steps) expect(card(s.name)).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "AI-managed projects" }), { button: 0 });
    for (const s of views[1].steps) expect(card(s.name)).toBeTruthy();
    expect(window.location.search).toBe("?view=managed");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Today" }), { button: 0 });
    expect(window.location.search).toBe("");
  });

  it("follows the URL, so the rail's link leads back to today", () => {
    open("managed");
    expect(screen.getByRole("tab", { name: "AI-managed projects" }).getAttribute("aria-selected")).toBe("true");
    act(() => window.history.replaceState(null, "", "/ops/work-mode/workflow"));
    expect(screen.getByRole("tab", { name: "Today" }).getAttribute("aria-selected")).toBe("true");
  });

  it("marks exactly your steps with You and the unbuilt ones with Planned", () => {
    for (const view of views) {
      open(view.id);
      for (const s of view.steps) {
        expect(Boolean(within(card(s.name)).queryByText("You")), s.name).toBe(s.actor === "owner");
        expect(Boolean(within(card(s.name)).queryByText("Planned")), s.name).toBe(s.status === "planned");
      }
      cleanup();
    }
  });

  it("says every step and arrow in words, with who acts and where it leads", () => {
    for (const view of views) {
      open(view.id);
      const name = (id: string) => view.steps.find((s) => s.id === id)!.name;
      const items = within(words()).getAllByRole("listitem").map((li) => li.textContent ?? "");
      for (const s of view.steps) {
        const who = s.actor === "owner" ? "You" : s.actor === "system" ? "Automatic" : view.roles.find((r) => r.id === s.actor)!.name;
        expect(items.some((t) => t.startsWith(s.name) && t.includes(who)), s.name).toBe(true);
      }
      for (const a of view.arrows) expect(items.filter((t) => t === `${a.label}: goes to “${name(a.to)}”`).length, a.label).toBeGreaterThan(0);
      cleanup();
    }
  });

  it("hides the drawn lines from assistive tech", () => {
    const { container } = open("today");
    const svgs = [...container.querySelectorAll("svg")].filter((s) => !s.parentElement?.closest("svg"));
    expect(svgs.length).toBeGreaterThan(0);
    for (const s of svgs) expect(s.closest("[aria-hidden]")).not.toBeNull();
  });

  it("opens a role with its facts, and Escape closes it and returns to the button", async () => {
    open("today");
    const devops = views[0].roles.find((r) => r.id === "devops")!;
    const button = within(diagram()).getByRole("button", { name: /^Devops/ });
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Devops" });
    const fact = (term: string) => within(dialog).getByText(term, { selector: "dt" }).nextElementSibling!.textContent;
    expect(fact("Task")).toBe(devops.task);
    expect(fact("Model")).toBe("Sonnet");
    for (const t of devops.may) expect(fact("May")).toContain(t);
    for (const t of devops.may_not) expect(fact("May not")).toContain(t);
    for (const t of devops.started_by) expect(fact("What starts it")).toContain(t);
    expect(within(dialog).getByRole("link", { name: /source/i }).getAttribute("href")).toBe("https://github.com/milosanokklis-debug/ops-controller/blob/main/agents/devops.md");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("a planned role without data says it is not built yet; one with data says it is not in use yet", () => {
    open("managed");
    fireEvent.click(within(diagram()).getAllByRole("button", { name: /^Project planner/ })[0]);
    expect(within(screen.getByRole("dialog", { name: "Project planner" })).getByText(/not built yet/)).toBeTruthy();
    expect(screen.queryByText("May not")).toBeNull();
    cleanup();
    open("managed");
    fireEvent.click(within(diagram()).getByRole("button", { name: /^QA Kevin/ }));
    expect(within(screen.getByRole("dialog", { name: "QA Kevin" })).getByText(/not in use yet/)).toBeTruthy();
  });

  it("without data shows a message and the file on GitHub", () => {
    open("today", null);
    expect(screen.getByText(/could not be read/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /GitHub/ }).getAttribute("href")).toBe("https://github.com/milosanokklis-debug/ops-controller/blob/main/docs/workflow.json");
  });
});

describe("the page and its link", () => {
  it("checks the user, reads only the file and opens the view in the URL", async () => {
    window.history.replaceState(null, "", "/ops/work-mode/workflow?view=managed");
    render(await WorkflowPage());
    expect(auth.requireUser).toHaveBeenCalled();
    expect(urls.length).toBe(1);
    expect(urls[0].startsWith(RAW)).toBe(true);
    expect(screen.getByRole("tab", { name: "AI-managed projects" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("link", { name: "Workflow" })[0].getAttribute("aria-current")).toBe("page");
  });

  it.each(["personal", "work", "hub", "concierge"] as const)("the %s sidebar links to it", (lane) => {
    render(<WorkShell lane={lane} board={null}><p /></WorkShell>);
    expect(screen.getAllByRole("link", { name: "Workflow" })[0].getAttribute("href")).toBe("/ops/work-mode/workflow");
  });
});
