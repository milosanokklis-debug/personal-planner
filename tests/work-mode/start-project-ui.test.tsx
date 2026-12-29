// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Project } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@/lib/ops/job-state";
import { jobView, loadJobView } from "@/lib/ops/work-mode-board";
import type { PersonClient } from "@/lib/ops/hub";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { JobPane } from "@/components/work-mode/job-pane";

// Hub v3.27/v3.30: a project's plan job shows Start project while the project is planning with a section.
const job = (extra: Partial<Job> = {}): Job => ({
  id: "j1", lane: "work", repo: "acme/api", path: ".", title: "Plan project: Big", prompt: "Build it\nProject: p1", state: "needs_answers",
  idempotency_key: "k", attempts: 0, lease_expires_at: null, pr_url: null, note: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  flow: "v3", drive: "plan", questions: [], flags: [], progress: [], project_id: "p1", section_key: null, project_role: "plan", ...extra,
} as Job);
const section = { key: "a", title: "A", summary: "do a", repo: "acme/api", related_repos: [], depends_on: [], position: 0, tries: 0, skipped_at: null, state: "ready", job: null };
const project = (extra: Partial<Project> = {}): Project => ({ id: "p1", state: "planning", sections: [section], ...extra } as Project);

let calls: [string, RequestInit | undefined][] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })));
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    calls.push([String(u), init]);
    return new Response(JSON.stringify(String(u).includes("/chat") ? [] : {}), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Start project on a plan job", () => {
  it("shows on a planning plan job with a section and POSTs the start route", async () => {
    const v = jobView(job(), project());
    expect(v.startProject).toEqual({ projectId: "p1" });
    render(<JobPane initial={v} />);
    expect(screen.getByText(/From then on the project runs, approves and merges by itself within its limits\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    await vi.waitFor(() => expect(calls.some(([u, i]) => u === "/api/ops/projects/p1/start" && i?.method === "POST")).toBe(true));
  });

  it("does not show with zero sections, a non-plan job, a started project or no project read", () => {
    for (const v of [
      jobView(job(), project({ sections: [] })),
      jobView(job({ project_role: "section", section_key: "a" }), project()),
      jobView(job(), project({ state: "active" })),
      jobView(job()),
      jobView(job({ project_id: null, project_role: null })),
    ]) {
      expect(v.startProject ?? null).toBeNull();
      render(<JobPane initial={v} />);
      expect(screen.queryByRole("button", { name: "Start project" })).toBeNull();
      cleanup();
    }
  });

  it("still loads the plan job when its project cannot be read", async () => {
    const c = { getJob: async () => job(), getProject: async () => { throw new Error("hub 503"); } } as unknown as PersonClient;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const v = await loadJobView(c, "j1");
    expect(v.id).toBe("j1");
    expect(v.startProject).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
