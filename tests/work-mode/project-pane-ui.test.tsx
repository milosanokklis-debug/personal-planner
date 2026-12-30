// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectSection } from "@ops-hub/client";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }), useSearchParams: () => new URLSearchParams() }));
import { EtaPlans } from "@/components/work-mode/eta";
import { ProjectPane } from "@/components/work-mode/project-pane";

const section = (key: string, position: number, state: ProjectSection["state"], extra: Partial<ProjectSection> = {}): ProjectSection => ({
  key, position, title: `Section ${key}`, summary: `${key} summary`, repo: "acme/api", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", state, job: null, ...extra,
});
const job = (id: string, title: string, role: "plan" | "section" | "change") => ({
  id, lane: "work" as const, repo: "acme/api", title, state: "done" as const, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: role,
});
const change = (seq: number, text: string) => ({ seq, kind: "note" as const, section_key: null, job_id: null, text, actor: "agent:planner", created_at: `2026-11-0${seq}T10:00:00Z` });

const PROJECT: Project = {
  id: "proj-2", lane: "work", title: "Billing", proposal: "Move invoices to the new billing service.",
  doc: "# Billing plan\n\nSee [the spec](https://example.com/spec).\n\n<script>alert(1)</script> <img src=x onerror=alert(1)>",
  doc_version: 3, drive: "plan", state: "active", repos: ["acme/api", "acme/web"], idempotency_key: "k", created_by: "person:owner",
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-05T00:00:00Z",
  sections: [
    section("usage-page", 2, "blocked", { depends_on: ["webhooks"] }),
    section("schema", 0, "done", { job: { id: "job-b1", state: "done", title: "Schema", pr_url: null, pr_urls: [] } }),
    section("webhooks", 1, "failed", { tries: 2, depends_on: ["schema"], job: { id: "job-b2", state: "failed", title: "Webhooks", pr_url: null, pr_urls: [] } }),
  ],
  estimate: { bucket: "L", reason: "three repos", basis_job_ids: ["a", "b"], low_confidence: false },
  jobs: [job("job-b0", "Plan Billing", "plan"), job("job-b1", "Schema", "section"), job("job-b2", "Webhooks", "section"), job("job-b3", "Rename table", "change")],
  changes: [change(1, "Plan written"), change(2, "Schema merged"), change(3, "Webhooks failed")],
  usage: { runs: 7, cost_usd: 12.4, input_tokens: 70, output_tokens: 7 },
  usage_manual: { runs: 1, cost_usd: 0.9, input_tokens: 10, output_tokens: 1 },
};
const PAGE = { project: PROJECT, cap: 50, share: { pct: 30, cap: 50, over: false, text: "30% of the week, cap 50%", until: null }, schedules: [] };
let calls: { url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  calls = [];
  nav.refresh.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
    return Response.json(url.endsWith("/jobs") ? { id: "job-new" } : PROJECT, { status: url.endsWith("/jobs") ? 201 : 200 });
  }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const posted = (url: string) => calls.find((c) => c.url === url);
const confirmWith = (answer: boolean) => vi.spyOn(window, "confirm").mockReturnValue(answer);
/** Proposal, Doc, Changes and Usage start folded; these tests read inside them. */
const openPanels = () => { for (const id of ["proposal", "doc", "changes", "usage"]) localStorage.setItem(`wm-panel:proj-2:${id}`, "open"); };

describe("project page", () => {
  it("AC-4.1 the header shows the project's estimate from its open sized jobs", () => {
    const jobs = [
      { ...job("job-b1", "Schema", "section"), estimate: { bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, min_minutes: 200, max_minutes: 400 } },
      { ...job("job-b2", "Webhooks", "section"), state: "building" as const, estimate: { bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false, min_minutes: 45, max_minutes: 90 } },
    ];
    const sections = [section("schema", 0, "done", { job: { id: "job-b1", state: "done", title: "Schema", pr_url: null, pr_urls: [] } }), section("webhooks", 1, "active", { job: { id: "job-b2", state: "building", title: "Webhooks", pr_url: null, pr_urls: [] } })];
    const etas = { jobs: {}, projects: { "proj-2": { kind: "wait" as const, left: { lo: 45, hi: 90 }, waitsFor: "your answer", basis: "1 not sized" } } };
    render(<EtaPlans value={etas}><ProjectPane initial={{ ...PAGE, project: { ...PROJECT, sections, jobs } }} /></EtaPlans>);
    const eta = within(screen.getByRole("heading", { level: 1 }).parentElement!).getByTestId("project-eta-proj-2");
    expect(eta.textContent).toBe("~45-90 min left · waits for your answer · 1 not sized");
  });

  it("26666eca: the header shows the job counter: every non-plan job and those done", () => {
    const open = (j: ReturnType<typeof job>) => ({ ...j, state: "building" as const });
    const jobs = [job("job-b0", "Plan Billing", "plan"), job("job-b1", "Schema", "section"), open(job("job-b2", "Webhooks", "section")), open(job("job-b3", "Rename table", "change"))];
    const { unmount } = render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, jobs } }} />);
    expect(screen.getByRole("banner").textContent).toMatch(/1\/3 jobs done/);
    unmount();
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, jobs: [...jobs, open(job("job-b4", "From the console", "change"))] } }} />);
    expect(screen.getByRole("banner").textContent).toMatch(/1\/4 jobs done/);
  });

  it("change job subjob shows state and PR link", () => {
    const pr = (n: number) => `https://github.com/acme/api/pull/${n}`;
    const made = { ...job("job-c1", "From the console", "change"), state: "review" as const, pr_url: pr(9), section_key: null };
    const multi = { ...job("job-c2", "Two repos", "change"), state: "review" as const, pr_url: pr(10), pr_urls: [pr(10), "https://github.com/acme/web/pull/11"], section_key: null };
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, jobs: [...PROJECT.jobs, made, multi] } }} />);
    const rows = within(screen.getByRole("list", { name: "Project jobs" })).getAllByRole("listitem");
    const row = rows.find((r) => r.textContent?.includes("From the console"))!;
    expect(row.textContent).toMatch(/change · review/i);
    const link = within(row).getByRole("link", { name: /PR.*From the console/ });
    expect(link.getAttribute("href")).toBe(pr(9));
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toMatch(/noopener/);
    const two = rows.find((r) => r.textContent?.includes("Two repos"))!;
    expect(within(two).getAllByRole("link", { name: /PR.*Two repos/ }).map((a) => a.getAttribute("href"))).toEqual([pr(10), "https://github.com/acme/web/pull/11"]);
  });

  it("step 6: shows the title, proposal and estimate", () => {
    render(<ProjectPane initial={PAGE} />);
    expect(screen.getByRole("heading", { level: 1, name: /Billing/ })).toBeTruthy();
    expect(screen.getByText("Move invoices to the new billing service.")).toBeTruthy();
    expect(screen.getByRole("img", { name: /Estimate L/ })).toBeTruthy();
  });

  it("step 6: the doc renders markdown, keeps raw HTML as text and opens links safely", () => {
    openPanels();
    render(<ProjectPane initial={PAGE} />);
    const doc = screen.getByRole("region", { name: "Doc" });
    expect(within(doc).getByRole("heading", { name: "Billing plan" })).toBeTruthy();
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.textContent).toContain("<script>alert(1)</script>");
    expect(doc.textContent).toContain("<img src=x onerror=alert(1)>");
    const link = within(doc).getByRole("link", { name: /the spec/ });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("step 6: sections in position order with state, depends-on and job link", () => {
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show finished" }));
    const items = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem").filter((i) => within(i).queryByRole("heading"));
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["Section schema", "Section webhooks", "Section usage-page"]);
    expect(items[1].textContent).toMatch(/failed/);
    fireEvent.click(within(items[1]).getByRole("button", { name: /Details/ }));
    expect(items[1].textContent).toMatch(/depends on schema/);
    expect(within(items[1]).getByRole("link", { name: /Webhooks/ }).getAttribute("href")).toBe("/ops/work-mode/job/job-b2");
    expect(items[2].textContent).toMatch(/blocked/);
  });

  it("step 6: Retry and Skip POST the section routes", async () => {
    render(<ProjectPane initial={PAGE} />);
    const webhooks = within(within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem")[0]);
    fireEvent.click(webhooks.getByRole("button", { name: /Retry/ }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/sections/webhooks/retry")).toBeTruthy());
    fireEvent.click(webhooks.getByRole("button", { name: /Skip/ }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/sections/webhooks/skip")).toBeTruthy());
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("step 6: every project job, the changes log oldest first, counted and manual usage, the weekly share", () => {
    openPanels();
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show closed jobs" }));
    const jobs = within(screen.getByRole("list", { name: "Project jobs" })).getAllByRole("listitem");
    expect(jobs.map((j) => j.textContent)).toEqual([expect.stringMatching(/Plan Billing.*plan/), expect.stringMatching(/Rename table.*change/)]);
    expect(within(jobs[1]).getByRole("link").getAttribute("href")).toBe("/ops/work-mode/job/job-b3");
    const changes = within(screen.getByRole("list", { name: "Changes" })).getAllByRole("listitem");
    expect(changes.map((c) => c.textContent)).toEqual([expect.stringContaining("Plan written"), expect.stringContaining("Schema merged"), expect.stringContaining("Webhooks failed")]);
    const usage = screen.getByRole("table", { name: "Usage" });
    expect(within(usage).getByRole("row", { name: /Counted.*7.*\$12\.40/ })).toBeTruthy();
    expect(within(usage).getByRole("row", { name: /Manual.*1.*\$0\.90/ })).toBeTruthy();
    expect(screen.getByText("30% of the week, cap 50%")).toBeTruthy();
  });

  const usagePanel = (over: Partial<Project>) => {
    openPanels();
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, ...over } }} />);
    return screen.getByRole("table", { name: "Usage" });
  };
  const HIGHER = "Earlier runs of this project were deleted before their cost was kept. The real total is higher.";

  it("cost totals: the table names the unit, the runs without a cost and that earlier runs are missing", () => {
    const usage = usagePanel({ usage: { ...PROJECT.usage, runs_without_cost: 2 }, usage_manual: { ...PROJECT.usage_manual, runs_without_cost: 0 }, usage_incomplete: true });
    expect(within(usage).getByRole("columnheader", { name: "Cost (USD)" })).toBeTruthy();
    expect(within(usage).getByRole("row", { name: /Counted.*7.*\$12\.40.*2 runs reported no cost/ })).toBeTruthy();
    expect(within(usage).getByRole("row", { name: /Manual/ }).textContent).not.toMatch(/reported no cost/);
    expect(screen.getByText(HIGHER)).toBeTruthy();
  });

  it("cost totals: complete numbers and an older hub without the fields show no note", () => {
    expect(usagePanel({ usage_incomplete: false }).textContent).not.toMatch(/reported no cost/);
    expect(screen.queryByText(HIGHER)).toBeNull();
    cleanup();
    expect(usagePanel({}).textContent).not.toMatch(/reported no cost/);
    expect(screen.queryByText(HIGHER)).toBeNull();
  });

  it("step 6: switching to AUTO asks first and only then POSTs drive auto", async () => {
    const ask = confirmWith(false);
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to AUTO" }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => !c.url.endsWith("/console"))).toHaveLength(0);
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Switch to AUTO" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/drive")?.body).toEqual({ drive: "auto" }));
  });

  it("step 6: switching back to PLAN needs no confirm", async () => {
    const ask = confirmWith(false);
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, drive: "auto" } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to PLAN" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/drive")?.body).toEqual({ drive: "plan" }));
    expect(ask).not.toHaveBeenCalled();
  });

  it("step 6: Archive asks first, then POSTs state archived", async () => {
    const ask = confirmWith(false);
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(calls.filter((c) => !c.url.endsWith("/console"))).toHaveLength(0);
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/state")?.body).toEqual({ state: "archived" }));
  });

  it("step 6: Pause on an active project, Resume on a paused one, Start on a planning one", async () => {
    render(<ProjectPane initial={PAGE} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/state")?.body).toEqual({ state: "paused" }));
    cleanup();
    calls = [];
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, state: "paused" } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/state")?.body).toEqual({ state: "active" }));
    cleanup();
    calls = [];
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, state: "planning" } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/start")).toBeTruthy());
  });

  it("step 6: Spawn job POSTs title, prompt and repo to the project's jobs", async () => {
    render(<ProjectPane initial={PAGE} />);
    const form = within(screen.getByRole("form", { name: "Spawn job" }));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Rename table" } });
    fireEvent.change(form.getByLabelText("Prompt"), { target: { value: "Rename invoices to bills." } });
    fireEvent.change(form.getByLabelText(/^Repo/), { target: { value: "acme/web" } });
    fireEvent.click(form.getByRole("button", { name: "Spawn job" }));
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/jobs")).toBeTruthy());
    expect(posted("/api/ops/projects/proj-2/jobs")!.body).toMatchObject({ title: "Rename table", prompt: "Rename invoices to bills.", repo: "acme/web", priority: 2 });
    expect(typeof posted("/api/ops/projects/proj-2/jobs")!.body.idempotency_key).toBe("string");
  });

  it("review: a markdown image in the doc shows its alt text and loads nothing", () => {
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, doc: "![tracking pixel](https://evil.example/p.png)" } }} />);
    const doc = screen.getByRole("region", { name: "Doc" });
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.textContent).toContain("tracking pixel");
  });

  it("review: a new project with no sections, jobs or changes says so", () => {
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, sections: [], jobs: [], changes: [] } }} />);
    expect(screen.getByText("No sections yet: the planner writes them.")).toBeTruthy();
    expect(screen.getByText("No jobs yet.")).toBeTruthy();
    expect(screen.getByText("No changes yet.")).toBeTruthy();
  });

  it("step 3: closed own jobs stay hidden until Show closed jobs is checked", () => {
    const jobs = [{ ...job("j1", "Running one", "change"), state: "running" as const }, { ...job("j2", "Cancelled one", "change"), state: "cancelled" as const }, job("job-b2", "Webhooks", "section")];
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, jobs } }} />);
    const own = () => within(screen.getByRole("list", { name: "Project jobs" })).queryAllByRole("link").map((l) => l.textContent);
    expect(own()).toEqual([expect.stringMatching(/Running one/)]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show closed jobs" }));
    expect(own()).toEqual([expect.stringMatching(/Running one/), expect.stringMatching(/Cancelled one/)]);
  });

  it("step 3: when every project job is closed it says No open jobs. and keeps the toggle", () => {
    render(<ProjectPane initial={PAGE} />);
    expect(screen.getByText("No open jobs.")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Show closed jobs" })).toBeTruthy();
  });

  it("review: a failed Spawn job shows its error inside the form", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "hub_unavailable" }, { status: 503 })));
    render(<ProjectPane initial={PAGE} />);
    const form = screen.getByRole("form", { name: "Spawn job" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "t" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Prompt" }), { target: { value: "p" } });
    fireEvent.click(within(form).getByRole("button", { name: "Spawn job" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("The hub is unavailable.");
  });
});

describe("project page: sections column, subjobs and Start selected (step 8)", () => {
  const M = { bucket: "M" as const, reason: "r", basis_job_ids: [], low_confidence: false };
  const RUNNING: Project = {
    ...PROJECT,
    sections: [
      section("a", 0, "ready"), section("b", 1, "ready"),
      section("c", 2, "active", { job: { id: "j1", state: "building", title: "Billing: Section c", pr_url: null, pr_urls: [] } }),
      section("d", 3, "blocked", { depends_on: ["c"] }),
    ],
    jobs: [job("job-b0", "Plan Billing", "plan"), { ...job("j1", "Billing: Section c", "section"), state: "building" as const, estimate: M }, job("job-b3", "Rename table", "change")],
  };
  const items = () => within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem");

  it("the sections list sits in the side column", () => {
    render(<ProjectPane initial={{ ...PAGE, project: RUNNING }} />);
    expect(within(screen.getByTestId("project-side")).getByRole("list", { name: "Sections" })).toBeTruthy();
    expect(within(screen.getByTestId("project-side")).queryByRole("list", { name: "Project jobs" })).toBeNull();
  });

  it("a section's job is a subjob link in its item with state and size, and not listed again under Project jobs", () => {
    render(<ProjectPane initial={{ ...PAGE, project: RUNNING }} />);
    const c = items().find((i) => within(i).queryByRole("heading", { name: "Section c" }))!;
    fireEvent.click(within(c).getByRole("button", { name: /Details/ }));
    const link = within(c).getByRole("link", { name: /Billing: Section c/ });
    expect(link.getAttribute("href")).toBe("/ops/work-mode/job/j1");
    expect(link.textContent).toMatch(/building/i);
    expect(within(link).getByRole("img", { name: /Estimate M/ })).toBeTruthy();
    const jobs = within(screen.getByRole("list", { name: "Project jobs" }));
    expect(jobs.queryByRole("link", { name: /Billing: Section c/ })).toBeNull();
  });

  it("review: a section's earlier try (no longer its job) stays listed under Project jobs", () => {
    const retried = { ...RUNNING, jobs: [...RUNNING.jobs, { ...job("j0", "Billing: Section c", "section"), state: "failed" as const }] };
    render(<ProjectPane initial={{ ...PAGE, project: retried }} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show closed jobs" }));
    const own = within(screen.getByRole("list", { name: "Project jobs" })).getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(own).toContain("/ops/work-mode/job/j0");
    expect(own).not.toContain("/ops/work-mode/job/j1");
  });

  it("ticking ready sections and pressing Start selected posts their keys once", async () => {
    render(<ProjectPane initial={{ ...PAGE, project: RUNNING }} />);
    const start = screen.getByRole("button", { name: /Start selected/ }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(screen.queryByRole("checkbox", { name: /Section c/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /Section d/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Section a/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Section b/ }));
    expect(start.textContent).toMatch(/Start selected \(2\)/);
    fireEvent.click(start);
    await waitFor(() => expect(posted("/api/ops/projects/proj-2/sections/start")?.body).toEqual({ keys: ["a", "b"] }));
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("a marked section shows a starts-together chip and no checkbox; a done project offers no Start selected", () => {
    const marked = { ...RUNNING, sections: RUNNING.sections.map((x) => (x.key === "a" ? { ...x, start_requested_at: "2026-12-04T10:00:00Z" } : x)) };
    render(<ProjectPane initial={{ ...PAGE, project: marked }} />);
    const a = items()[0];
    expect(within(a).getByText("starts together")).toBeTruthy();
    expect(within(a).queryByRole("checkbox")).toBeNull();
    cleanup();
    render(<ProjectPane initial={{ ...PAGE, project: { ...RUNNING, state: "done" } }} />);
    expect(screen.queryByRole("button", { name: /Start selected/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /^Select / })).toBeNull();
  });
});

describe("project page: running jobs, count and compact steps", () => {
  const withJobs = (jobs: Project["jobs"], sections = PROJECT.sections): { project: Project; cap: number; share: null; schedules: [] } => ({ project: { ...PROJECT, sections, jobs }, cap: 50, share: null, schedules: [] });
  const run = (id: string, title: string, state: "running" | "done" | "building", role: "plan" | "section" | "change" = "change") => ({ ...job(id, title, role), state });

  it("a Running jobs list right after the header shows exactly the running jobs, with state and link", () => {
    render(<ProjectPane initial={withJobs([run("r1", "Fix login", "running"), run("r2", "Add tests", "running", "section"), run("d1", "Old", "done")])} />);
    const list = screen.getByRole("list", { name: "Running jobs" });
    const links = within(list).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/ops/work-mode/job/r1", "/ops/work-mode/job/r2"]);
    expect(list.textContent).toMatch(/Fix login.*running/);
    expect(screen.getByRole("heading", { level: 1 }).parentElement!.nextElementSibling?.contains(list)).toBe(true);
  });

  it("no Running jobs list when nothing runs", () => {
    render(<ProjectPane initial={PAGE} />);
    expect(screen.queryByRole("list", { name: "Running jobs" })).toBeNull();
  });

  it("the header total counts every job but a section's current one: 3 sections and 1 spawned job read x/4, plus plan and change jobs x/5", () => {
    render(<ProjectPane initial={withJobs([run("c1", "Rename", "running")])} />);
    expect(screen.getByRole("heading", { level: 1 }).parentElement!.textContent).toMatch(/\b1\/4 done/);
    cleanup();
    render(<ProjectPane initial={PAGE} />);
    expect(screen.getByRole("heading", { level: 1 }).parentElement!.textContent).toMatch(/\b3\/5 done/);
  });

  it("a row shows number, title and state; summary, repos and depends-on only after Details opens", () => {
    render(<ProjectPane initial={PAGE} />);
    const row = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem")[0];
    expect(row.textContent).toMatch(/^2\.Section webhooks/);
    expect(row.textContent).not.toMatch(/webhooks summary|acme\/api|depends on/);
    const btn = within(row).getByRole("button", { name: /Details/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(row.textContent).toMatch(/webhooks summary/);
    expect(row.textContent).toMatch(/acme\/api/);
    expect(row.textContent).toMatch(/depends on schema/);
  });

  it("finished steps are hidden by default and come back with the Show finished switch", () => {
    render(<ProjectPane initial={PAGE} />);
    const titles = () => within(screen.getByRole("list", { name: "Sections" })).getAllByRole("heading").map((h) => h.textContent);
    expect(titles()).toEqual(["Section webhooks", "Section usage-page"]);
    const toggle = screen.getByRole("checkbox", { name: "Show finished" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(titles()).toEqual(["Section schema", "Section webhooks", "Section usage-page"]);
  });

  it("every job sits in the same list in order with state and link, section jobs right after their section", () => {
    const jobs = [run("job-b1", "Schema", "done", "section"), run("sp", "Hotfix", "building"), run("job-b2", "Webhooks", "done", "section")];
    render(<ProjectPane initial={withJobs(jobs)} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show finished" }));
    const rows = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Section schema/), expect.stringMatching(/^Schema.*done.*schema/), expect.stringMatching(/Hotfix.*building/),
      expect.stringMatching(/Section webhooks/), expect.stringMatching(/^Webhooks.*done.*webhooks/), expect.stringMatching(/Section usage-page/),
    ]);
    expect(within(rows[2]).getByRole("link", { name: /Hotfix/ }).getAttribute("href")).toBe("/ops/work-mode/job/sp");
  });

  it("a building section job and a review pm: fix job are running, each a subtask row with state, PR link and section, and counted", () => {
    const pr = (n: number) => `https://github.com/acme/api/pull/${n}`;
    const sections = [
      section("schema", 0, "done", { job: { id: "job-b1", state: "done", title: "Schema", pr_url: null, pr_urls: [] } }),
      section("webhooks", 1, "active", { job: { id: "job-b2", state: "building", title: "Webhooks", pr_url: pr(7), pr_urls: [pr(7)] } }),
      section("usage-page", 2, "blocked"),
    ];
    const jobs = [
      { ...job("job-b0", "Plan Billing", "plan"), section_key: null },
      { ...job("job-b1", "Schema", "section"), section_key: "schema" },
      { ...job("job-b2", "Webhooks", "section"), state: "building" as const, pr_url: pr(7), section_key: "webhooks" },
      { ...job("pm1", "Fix webhook retries", "change"), state: "review" as const, pr_url: pr(8), section_key: null },
    ];
    render(<ProjectPane initial={withJobs(jobs, sections)} />);
    const running = within(screen.getByRole("list", { name: "Running jobs" })).getAllByRole("link");
    expect(running.map((l) => l.getAttribute("href"))).toEqual(["/ops/work-mode/job/job-b2", "/ops/work-mode/job/pm1"]);
    expect(screen.getByRole("heading", { level: 1 }).parentElement!.textContent).toMatch(/\b2\/5 done/);
    const rows = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem");
    const rowOf = (id: string) => rows.find((r) => r.querySelector(`a[href="/ops/work-mode/job/${id}"]`))!;
    for (const [id, title, state, n] of [["job-b2", "Webhooks", "building", 7], ["pm1", "Fix webhook retries", "review", 8]] as const) {
      const row = rowOf(id);
      const jobLink = row.querySelector<HTMLAnchorElement>(`a[href="/ops/work-mode/job/${id}"]`)!;
      expect(jobLink.textContent).toMatch(new RegExp(title));
      expect(jobLink.textContent).toMatch(new RegExp(state, "i"));
      const prLink = within(row).getByRole("link", { name: new RegExp(`PR.*${title}`) });
      expect(prLink.getAttribute("href")).toBe(pr(n));
      expect(prLink.getAttribute("target")).toBe("_blank");
      expect(prLink.getAttribute("rel")).toMatch(/noopener/);
      expect(jobLink.contains(prLink)).toBe(false);
    }
    expect(within(rowOf("job-b2")).getByText("webhooks")).toBeTruthy();
    expect(within(rowOf("pm1")).queryByText("webhooks")).toBeNull();
    expect(rows.indexOf(rowOf("job-b2"))).toBe(rows.findIndex((r) => /Section webhooks/.test(r.textContent ?? "")) + 1);
  });
});

describe("project label on the project page (step 6d)", () => {
  it("the header shows the label and the same picker PATCHes it", async () => {
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, label: "ongoing" } }} />);
    const header = screen.getByRole("banner");
    expect(within(header).getByText("ongoing", { selector: "[data-slot=status-chip] span" })).toBeTruthy();
    const picker = screen.getByRole("combobox", { name: "Label of Billing" }) as HTMLSelectElement;
    expect(picker.value).toBe("ongoing");
    fireEvent.change(picker, { target: { value: "archived" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(posted("/api/ops/projects/proj-2")?.body).toEqual({ label: "archived" });
  });

  it("any project kind: a workspace's page has the picker too", async () => {
    render(<ProjectPane initial={{ ...PAGE, project: { ...PROJECT, kind: "workspace", label: "paused" } }} />);
    const picker = screen.getByRole("combobox", { name: "Label of Billing" }) as HTMLSelectElement;
    expect(picker.value).toBe("paused");
    fireEvent.change(picker, { target: { value: "" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(posted("/api/ops/projects/proj-2")?.body).toEqual({ label: null });
  });

  it("no label: no chip, and the picker says No label", () => {
    render(<ProjectPane initial={PAGE} />);
    expect((screen.getByRole("combobox", { name: "Label of Billing" }) as HTMLSelectElement).value).toBe("");
    expect(within(screen.getByRole("banner")).queryAllByText("ongoing", { selector: "[data-slot=status-chip] span" })).toEqual([]);
  });
});
