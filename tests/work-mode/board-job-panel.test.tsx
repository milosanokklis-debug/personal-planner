// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobState } from "@/lib/ops/job-state";
import type { Card, ColumnKey, Overview } from "@/lib/ops/work-mode-overview";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode/board",
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(React.useSyncExternalStore((cb) => { window.addEventListener("popstate", cb); return () => window.removeEventListener("popstate", cb); }, () => window.location.search)),
}));
import { BoardPane } from "@/components/work-mode/board-pane";

const card = (id: string, column: ColumnKey, state: JobState, over: Partial<Card> = {}): Card => ({
  id, title: `Job ${id}`, state, column, group: "p1", repo: "o/web", relatedRepos: ["o/api"], prUrls: ["https://github.com/o/web/pull/7"], createdAt: "2026-12-10T17:00:00Z", closedAt: null, ...over,
});
const OV: Overview = {
  lane: "work", capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }],
  cards: [card("build", "in_progress", "building")],
};
const ENDED = [
  card("login", "done", "done", { title: "<b>Add login</b>", closedAt: "2026-12-15T17:00:00Z" }), card("plain", "done", "failed", { closedAt: "2026-12-14T17:00:00Z" }),
  ...Array.from({ length: 30 }, (_, i) => card(`old${i}`, "done", "done", { closedAt: "2026-11-01T17:00:00Z" })),
];
const HUB_JOBS: Record<string, Partial<Job>> = {
  login: {
    handoff: "# Plan\n\n## Goal\nLet people <i>sign in</i>.\n\n### Why\nIt is needed.\n\n## Steps\nSecret steps", brief: "The brief", prompt: "The prompt", note: "Merged <script>alert(1)</script> it.\n[image:0123456789abcdef0123456789abcdef]",
    progress: [{ at: "2026-12-11T12:00:00Z", text: "Qualifier read it" }, { at: "2026-12-12T17:00:00Z", text: "Builder started" }] as Job["progress"],
  },
  plain: { handoff: null, brief: null, prompt: `Fix the page. ${"x".repeat(2000)}`, note: null, created_at: "2026-12-10T17:00:00Z", progress: [] },
  build: { handoff: "No headings here", brief: "Build the cart", prompt: "The prompt", note: null, progress: [{ at: "2026-12-12T17:00:00Z", text: "Builder: step 1" }, { at: "2026-12-13T17:00:00Z", text: "Step 2 of 4 done" }] as Job["progress"] },
};
let reads: string[];
let jobAnswer: (id: string) => Response | Promise<Response>;
const jobReads = () => reads.filter((u) => u.startsWith("/api/ops/jobs/"));
const hubJob = (id: string) => Response.json({ job: { id, prompt: "The prompt", ...HUB_JOBS[id] } });
const open = async (query = "lane=work&project=p1") => {
  window.history.replaceState(null, "", `/ops/work-mode/board?${query}`);
  const view = render(<div className="wm-root"><BoardPane overview={OV} period="30" routine={false} repos={[]} /></div>);
  await screen.findByRole("list", { name: "Summary of Checkout" });
  return view;
};
const row = (name: RegExp) => screen.getByRole("button", { name });
const panel = (name = "<b>Add login</b>") => screen.findByRole("complementary", { name });

beforeEach(() => {
  reads = [];
  jobAnswer = hubJob;
  vi.stubGlobal("fetch", async (url: string) => {
    reads.push(url);
    return url.startsWith("/api/ops/jobs/") ? jobAnswer(url.split("/").at(-1)!) : Response.json({ cards: ENDED, capped: false });
  });
  const push = window.history.pushState;
  vi.spyOn(window.history, "pushState").mockImplementation(function (this: History, ...a) { push.apply(window.history, a); act(() => { window.dispatchEvent(new PopStateEvent("popstate")); }); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a job opened from the timeline", () => {
  it("is read only after a click, once, and says what it was for and what was done", async () => {
    await open();
    expect(jobReads()).toEqual([]);
    fireEvent.click(row(/Add login/));
    expect(window.location.search).toBe("?lane=work&project=p1&job=login");
    const p = await panel();
    await within(p).findByRole("heading", { name: "What it was for" });
    expect(jobReads()).toEqual(["/api/ops/jobs/login"]);
    const said = p.textContent!;
    expect(said).toContain("Let people <i>sign in</i>.");
    expect(said).toContain("It is needed.");
    expect(said).not.toMatch(/Secret steps|The brief|The prompt|\[image:/);
    expect(within(p).getByRole("heading", { name: "What was done" }).parentElement!.textContent).toContain("Merged <script>alert(1)</script> it.");
    expect(p.querySelector("script, i, b")).toBeNull();
    const facts = Object.fromEntries([...p.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]));
    expect(facts).toEqual({ Status: "Finished", Started: "Dec 12, 12:00 PM", Finished: "Dec 15, 12:00 PM", Repos: "o/webo/api", "Pull requests": "PR #7" });
    expect(within(p).getByRole("link", { name: "PR #7 of <b>Add login</b>" }).getAttribute("href")).toBe("https://github.com/o/web/pull/7");
    expect(within(p).getByRole("link", { name: "Open the full job page" }).getAttribute("href")).toBe("/ops/work-mode/job/login");
    expect(within(p).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Close job"]);
  });

  it("falls back to the brief, then the start of the prompt, and to the last progress", async () => {
    await open();
    fireEvent.click(row(/Job build/));
    const p = await panel("Job build");
    expect((await within(p).findByRole("heading", { name: "Latest update" })).parentElement!.textContent).toContain("Step 2 of 4 done");
    expect(p.textContent).toContain("Build the cart");
    fireEvent.click(row(/Job plain/));
    const q = await panel("Job plain");
    const purpose = (await within(q).findByRole("heading", { name: "What it was for" })).parentElement!.textContent!;
    expect(purpose).toContain("Fix the page.");
    expect(purpose.length).toBeLessThan(700);
    expect(q.textContent).toContain("Nothing was written down.");
    expect(q.textContent).toMatch(/AddedDec 10, 12:00 PMEndedDec 14, 12:00 PM/);
  });

  it("closes on Close, Escape and Back, and gives the focus back to the job", async () => {
    await open();
    const gone = () => waitFor(() => expect(screen.queryByRole("complementary", { name: "<b>Add login</b>" })).toBeNull());
    for (const close of [
      () => fireEvent.click(screen.getByRole("button", { name: "Close job" })),
      () => fireEvent.keyDown(document.body, { key: "Escape" }),
      () => act(() => window.history.back()),
    ]) {
      fireEvent.click(row(/Add login/));
      expect(document.activeElement?.textContent).toBe("<b>Add login</b>");
      await panel();
      close();
      await gone();
      expect(window.location.search).toBe("?lane=work&project=p1");
      expect(document.activeElement).toBe(row(/Add login/));
    }
  });

  it("opens from the URL, an older job too, and says when the job is not here without reading it", async () => {
    await open("lane=work&project=p1&job=old29");
    await panel("Job old29");
    expect(row(/Job old29/)).toBeTruthy();
    expect(jobReads()).toEqual(["/api/ops/jobs/old29"]);
    cleanup();
    reads = [];
    await open("lane=work&project=p1&job=someone-elses");
    expect(await screen.findByText("This job is not on this board.")).toBeTruthy();
    expect(jobReads()).toEqual([]);
  });

  it("never shows a slow earlier answer in the current job, and offers a retry after a failure", async () => {
    let late = (_: Response) => {};
    jobAnswer = (id) => (id === "login" ? new Promise<Response>((r) => { late = r; }) : Response.json({ error: "hub_unavailable" }, { status: 503 }));
    await open();
    fireEvent.click(row(/Add login/));
    fireEvent.click(row(/Job build/));
    const p = await panel("Job build");
    expect(await within(p).findByText("The hub is unavailable.")).toBeTruthy();
    await act(async () => late(hubJob("login")));
    expect(document.body.textContent).not.toContain("sign in");
    jobAnswer = hubJob;
    fireEvent.click(within(p).getByRole("button", { name: "Retry" }));
    expect(await within(p).findByText("Build the cart")).toBeTruthy();
  });

  it("is a full-height sheet on a phone, inside the Work Mode frame", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    await open();
    fireEvent.click(row(/Add login/));
    const sheet = await screen.findByRole("dialog", { name: "<b>Add login</b>" });
    expect(sheet.closest(".wm-root")).toBeTruthy();
    expect(await within(sheet).findByText("Open the full job page")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close job" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row(/Add login/)));
  });

  it("says that a job is not here on an empty timeline too, and closes", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ cards: [], capped: false }));
    window.history.replaceState(null, "", "/ops/work-mode/board?lane=work&project=o%2Fempty&job=x");
    render(<div className="wm-root"><BoardPane overview={OV} period="30" routine={false} repos={[]} /></div>);
    expect(await screen.findByText("This job is not on this board.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByText("This job is not on this board.")).toBeNull());
    expect(window.location.search).not.toContain("job=");
  });

  it("closes when the project or view changes", async () => {
    await open("lane=work&project=p1&job=login");
    await panel();
    expect(screen.getByRole("link", { name: "All projects" }).getAttribute("href")).toBe("/ops/work-mode/board?lane=work");
    fireEvent.change(screen.getByLabelText("Project or repo"), { target: { value: "o/web" } });
    expect(window.location.search).toBe("?lane=work&project=o%2Fweb");
  });
});
