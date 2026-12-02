// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardRepo, JobView } from "@/lib/ops/work-mode-board";
import type { LaneDashboard } from "@/lib/ops/work-mode-dashboard";
import type { ConsoleSnapshot } from "@/lib/ops/console";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { ConsolePane } from "@/components/work-mode/console-pane";
import { DashboardPane } from "@/components/work-mode/dashboard-pane";
import { JobChatPane } from "@/components/work-mode/job-chat-pane";
import { JobPane } from "@/components/work-mode/job-pane";
import { NewJobForm } from "@/components/work-mode/new-job-form";
import { RepoPane } from "@/components/work-mode/repo-pane";

// Each pane's panels get the entry animation class while Work Mode motion is on, and never while it is off.
const DASH: LaneDashboard = {
  lane: "work",
  stats: { total: 2, open: 1, needsYou: 1, running: 0, review: 0, helpmee: 0, devops: 0, passRate: { rate: null, passed: 0, total: 0 }, buildTimeMs: null, last7: { done: 0, failed: 0, prs: 0 } },
  repos: [{ repo: "acme/api", status: "needs_you", jobs: 1, open: 1, openQuestions: 1, lastActivity: null, byState: [{ state: "needs_answers", count: 1 }] }],
  needsYou: [{ id: "j1", title: "Rate limits", repo: "acme/api", state: "needs_answers", reasons: ["needs answers"], action: "Answer", lastActivity: null }],
};
const SNAP: ConsoleSnapshot = {
  console: { lane: "work", state: "idle", session_id: "s", reset_at: null, status: null, last_seq: 1, pending: { owner: false, events: 0 }, turn: null },
  messages: [{ seq: 1, lane: "work", role: "console", kind: "text", body: { text: "hello" }, created_at: "2026-11-29T00:00:00Z" }],
};
const JOB: JobView = {
  id: "j1", lane: "work", repo: "acme/api", title: "Rate limits", state: "needs_answers", prompt: "Add limits", brief: null, note: null,
  prUrl: null, lastActivity: null, step: { step: 2, of: 3 },
  progress: [{ id: "p1", at: "2026-11-29T00:00:00Z", actor: "qualifier", text: "Asked the owner", issueUrl: null, prUrl: null, step: 2, of: 3 }],
  flags: [], questions: [{ id: "q1", text: "Per user or per IP?", asked_at: "2026-11-29T00:00:00Z", answer: null, answered_at: null, answered_by: null, audience: "owner" }],
  actions: { submit: false, approve: false, reject: false, cancel: true },
};
const REPO: BoardRepo = {
  repo: "acme/api", status: "running", openQuestions: 0, lastActivity: null,
  jobs: [{ id: "a", title: "Building job", state: "building", repo: "acme/api", relatedRepos: [], flags: [], openQuestions: 0, lastActivity: null }],
};

const PANES: [string, () => React.ReactElement][] = [
  ["DashboardPane", () => <DashboardPane lane="work" initial={DASH}><p>usage</p></DashboardPane>],
  ["ConsolePane", () => <ConsolePane lane="work" initial={SNAP} />],
  ["JobPane", () => <JobPane initial={JOB} />],
  ["JobChatPane", () => <JobChatPane jobId="j1" state="needs_answers" canChat />],
  ["RepoPane", () => <RepoPane lane="work" repo={REPO} />],
  ["NewJobForm", () => <NewJobForm lane="work" repos={["acme/api"]} />],
];

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })));
  vi.stubGlobal("fetch", vi.fn(async (u: string) => new Response(JSON.stringify(String(u).includes("/chat") ? [] : {}), { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("pane entry animation follows the motion setting", () => {
  it.each(PANES)("%s: panels enter with motion on", (_name, pane) => {
    localStorage.setItem("wm-motion", "on");
    const { container } = render(pane());
    expect(container.querySelectorAll(".wm-enter").length).toBeGreaterThan(0);
  });

  it.each(PANES)("%s: nothing enters with motion off", (_name, pane) => {
    localStorage.setItem("wm-motion", "off");
    const { container } = render(pane());
    expect(container.querySelectorAll(".wm-enter")).toHaveLength(0);
  });

  it("the dashboard's stat strip carries hidden, inert corner brackets", () => {
    const { container } = render(PANES[0][1]());
    const brackets = container.querySelector("[aria-label='Lane statistics'] [data-wm-decor='brackets']");
    expect(brackets).not.toBeNull();
    expect(brackets?.getAttribute("aria-hidden")).toBe("true");
    expect(brackets?.className).toMatch(/pointer-events-none/);
  });
});
