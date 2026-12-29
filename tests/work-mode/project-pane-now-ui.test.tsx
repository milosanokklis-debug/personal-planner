// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectSection } from "@ops-hub/client";
import type { ProjectSchedule } from "@/lib/ops/project-schedules";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { EtaPlans } from "@/components/work-mode/eta";
import { ProjectPane } from "@/components/work-mode/project-pane";

const section = (key: string, position: number, state: ProjectSection["state"], title: string, job: ProjectSection["job"] = null): ProjectSection => ({
  key, position, title, summary: "", repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", state, job,
});
const job = (id: string, title: string, state: Project["jobs"][number]["state"], role: "plan" | "section" | "change" = "change") => ({
  id, lane: "work" as const, repo: "acme/api", title, state, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: role,
});
const PROJECT: Project = {
  id: "proj-9", lane: "work", title: "Shop", proposal: "A shop.", doc: "", doc_version: 1, drive: "plan", state: "active", repos: ["acme/api"],
  idempotency_key: "k", created_by: "person:owner", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-05T00:00:00Z",
  sections: [
    section("cart", 0, "done", "Cart", { id: "j-cart", state: "done", title: "Cart", pr_url: null, pr_urls: [] }),
    section("pay", 1, "failed", "Payments", { id: "j-pay", state: "failed", title: "Payments", pr_url: null, pr_urls: [] }),
    section("search", 2, "ready", "Search"),
  ],
  estimate: { bucket: "M", reason: "r", basis_job_ids: [], low_confidence: false },
  jobs: [job("j-cart", "Cart", "done", "section"), job("j-pay", "Payments", "failed", "section"), job("j-fix", "Fix typo", "building")],
  changes: [], usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 },
};
const DAILY: ProjectSchedule = {
  id: "s1", project_id: "proj-9", cadence: "daily", at_hhmm: "09:00", weekday: null, title: "Bump deps", prompt: "p",
  next_run_at: "2026-12-22T14:00:00Z", ended_at: null,
};
const SHARE = { pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%", until: null };
const PAGE = { project: PROJECT, cap: 50, share: SHARE, schedules: [DAILY] };
let calls: { url: string; body: unknown }[] = [];

beforeEach(() => {
  calls = [];
  nav.refresh.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json(PROJECT);
  }));
});
const acts = () => calls.filter((c) => !c.url.endsWith("/console"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("project page header", () => {
  it("title, status, label with picker, progress bar with n/m done, ETA and a one-click Pause on the first line", async () => {
    render(<EtaPlans value={{ jobs: {}, projects: {} }}><ProjectPane initial={{ ...PAGE, project: { ...PROJECT, label: "ongoing" } }} /></EtaPlans>);
    const first = screen.getByRole("heading", { level: 1 }).parentElement!;
    expect(first.querySelector('[data-slot="status-chip"]')?.textContent).toBe("active");
    expect(within(first).getByText("ongoing", { selector: "[data-slot=status-chip] span" })).toBeTruthy();
    expect(within(first).getByRole("combobox", { name: "Label of Shop" })).toBeTruthy();
    expect(within(first).getByRole("img", { name: /^Sections: Done 1, Failed 1, To do 1/ })).toBeTruthy();
    expect(first.textContent).toMatch(/\b1\/4 done/);
    expect(within(first).getByTestId("project-eta-proj-9")).toBeTruthy();
    fireEvent.click(within(first).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(acts()).toEqual([{ url: "/api/ops/projects/proj-9/state", body: { state: "paused" } }]));
  });

  it("drive, done gate and estimate sit on a quieter second line", () => {
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, drive: "auto", verify_requested_at: "2026-11-05T00:00:00Z" } }} />);
    const second = screen.getByTestId("project-meta");
    expect(screen.getByText("AUTO").closest("[data-testid=project-meta]")).toBe(second);
    expect(screen.getByText("Verifying before done").closest("[data-testid=project-meta]")).toBe(second);
    expect(second.querySelector("h1, button")).toBeNull();
  });
});

describe("the Now strip", () => {
  const now = () => within(screen.getByRole("region", { name: "Now" }));

  it("lists the running job, what needs you, the next step and the next repeat", () => {
    render(<ProjectPane initial={PAGE} />);
    expect(now().getByRole("link", { name: /Fix typo/ })).toBeTruthy();
    expect(now().getByText(/Needs you/)).toBeTruthy();
    expect(now().getByText(/Payments/)).toBeTruthy();
    expect(now().getByText("Next step: Search")).toBeTruthy();
    expect(now().getByText("Next repeat: Bump deps Tue 9:00 AM ET")).toBeTruthy();
  });

  it("Retry on a failed section and Start on the next step are one click", async () => {
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(now().getByRole("button", { name: "Retry Payments" }));
    await waitFor(() => expect(acts()[0]).toEqual({ url: "/api/ops/projects/proj-9/sections/pay/retry", body: {} }));
    fireEvent.click(now().getByRole("button", { name: "Start Search" }));
    await waitFor(() => expect(acts()[1]).toEqual({ url: "/api/ops/projects/proj-9/sections/start", body: { keys: ["search"] } }));
  });

  it("over the cap it says project jobs are on hold until the reset", () => {
    render(<ProjectPane initial={{ ...PAGE, share: { ...SHARE, pct: 62, over: true, until: Date.parse("2026-12-24T14:00:00Z") / 1000 } }} />);
    expect(now().getByText("Project jobs are on hold until Thu 9:00 AM EST")).toBeTruthy();
  });

  it("Archive and Switch drive sit in a lower More actions group and still confirm", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ProjectPane initial={PAGE} />);
    const more = within(screen.getByRole("group", { name: "More actions" }));
    expect(more.queryByRole("button", { name: "Pause" })).toBeNull();
    fireEvent.click(more.getByRole("button", { name: "Archive" }));
    fireEvent.click(more.getByRole("button", { name: "Switch to AUTO" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(acts()).toEqual([]);
    const group = screen.getByRole("group", { name: "More actions" });
    expect(screen.getByRole("list", { name: "Project jobs" }).compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("schedules not loaded", () => {
  it("the Repeating jobs panel says so and offers no add form; the rest of the page shows", () => {
    render(<ProjectPane initial={{ ...PAGE, schedules: null }} />);
    expect(screen.getByText("Repeating jobs did not load. Reload to try again.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Add a repeating job" })).toBeNull();
    expect(screen.getByRole("region", { name: "Now" })).toBeTruthy();
  });
});

describe("calmer page order", () => {
  const toggle = (name: string) => screen.getByRole("button", { name });

  it("with nothing stored, Proposal, Doc, Changes and Usage start folded; Sections, Project jobs, Repeating jobs and the console start open", () => {
    localStorage.clear();
    render(<ProjectPane initial={PAGE} />);
    for (const name of ["Proposal", "Doc", "Changes", "Usage"]) expect(toggle(name).getAttribute("aria-expanded"), name).toBe("false");
    for (const name of ["Sections", "Project jobs", "Repeating jobs"]) expect(toggle(name).getAttribute("aria-expanded"), name).toBe("true");
    expect(screen.queryByRole("button", { name: /console/i })).toBeNull();
  });

  it("a stored open choice still wins", () => {
    localStorage.clear();
    localStorage.setItem("wm-panel:proj-9:proposal", "open");
    render(<ProjectPane initial={PAGE} />);
    expect(toggle("Proposal").getAttribute("aria-expanded")).toBe("true");
    localStorage.clear();
  });

  it("a ready section has its own Start with only its key; Start selected still works", async () => {
    render(<ProjectPane initial={PAGE} />);
    const sections = within(screen.getByRole("list", { name: "Sections" }));
    fireEvent.click(sections.getByRole("button", { name: "Start Search" }));
    await waitFor(() => expect(acts()[0]).toEqual({ url: "/api/ops/projects/proj-9/sections/start", body: { keys: ["search"] } }));
    fireEvent.click(sections.getByRole("checkbox", { name: "Select Search" }));
    fireEvent.click(screen.getByRole("button", { name: /Start selected/ }));
    await waitFor(() => expect(acts()[1]).toEqual({ url: "/api/ops/projects/proj-9/sections/start", body: { keys: ["search"] } }));
  });
});
