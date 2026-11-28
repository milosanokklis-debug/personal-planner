// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Flag, FlagKind, Job, Task } from "@ops-hub/client";

const h = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode/work",
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: h.refresh }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "Milo", picture: null }),
  requireApiUser: async () => ({ id: "u1", email: "u1@x.test", name: "Milo", picture: null }),
}));

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: "2026-11-27T12:00:00Z", ...over,
});
const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "work", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});
const flag = (kind: FlagKind, over: Partial<Flag> = {}): Flag => ({ id: `f-${kind}`, job_id: "j", kind, reason: "r", set_by: "w", set_at: "2026-11-27T00:00:00Z", cleared_at: null, cleared_by: null, ...over });
const JOBS = [
  job({ id: "j1", repo: "acme/api", title: "Fix login", pr_url: "https://github.com/acme/api/pull/4", last_activity_at: "2026-11-27T12:00:00Z",
    questions: [{ id: "q1", job_id: "j1", text: "Keep the old route?", answer: null, asked_at: "2026-11-27T00:00:00Z", answered_at: null, audience: "owner" }] }),
  job({ id: "j2", repo: "acme/web", title: "New header", state: "done", last_activity_at: "2026-11-26T12:00:00Z" }),
  job({ id: "j3", repo: "acme/web", title: "Broken CI", state: "failed", pr_url: "https://github.com/acme/ops/pull/9", flags: [flag("devops"), flag("helpmee")] }),
  job({ id: "j4", repo: "acme/web", title: "Deploy", state: "review", flags: [flag("devops"), flag("helpmee", { cleared_at: "2026-11-27T01:00:00Z" })] }),
];
let answered: string[] = [];

beforeAll(async () => {
  const { getDb, migrate } = await import("@/lib/db");
  migrate(getDb());
});
beforeEach(async () => {
  Object.assign(process.env, ENV);
  h.push.mockReset();
  answered = [];
  (await import("@/lib/ops/work-mode")).resetWorkModeCache();
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? (u.startsWith("/") ? `https://planner.example.com${u}` : u) : u instanceof URL ? u.toString() : u.url);
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (url.pathname.startsWith("/api/ops/questions/")) {
      answered.push(JSON.parse(String(init?.body)).answer);
      return ok({});
    }
    const key = url.pathname.replace("/v1/", "");
    if (key === "jobs") return ok(JOBS);
    if (key === "tasks") return ok(url.searchParams.get("status") === "open" ? [task({ id: "t1", title: "Dentist appointment" })] : []);
    if (key === "events" || key === "usage") return ok([]);
    return ok({ error: "not_found", detail: "" }, 404);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("Work tab", () => {
  it("lists projects from hub jobs and no tasks", async () => {
    const { WorkContent } = await import("@/components/work-mode/views");
    render(await WorkContent({ selected: null }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("acme/api")).toBeTruthy();
    expect(within(table).getByText("acme/web")).toBeTruthy();
    expect(screen.queryByText("Dentist appointment")).toBeNull();
    const pr = within(within(table).getByText("acme/api").closest("tr")!).getByRole("link", { name: /pull requests/ });
    expect(pr.getAttribute("href")).toBe("https://github.com/acme/api/pull/4");
  });

  it("shows the job statistics: per state, pass rate, devops and HELPMEE counts, and the last 7 days", async () => {
    const { WorkContent } = await import("@/components/work-mode/views");
    render(await WorkContent({ selected: null }));
    const strip = screen.getByRole("region", { name: "Job statistics" });
    const tile = (label: string) => within(strip).getByText(label, { selector: "dt" }).parentElement!;
    expect(within(tile("Jobs per state")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["building1", "review1", "done1", "failed1"]);
    expect(within(tile("PR pass rate")).getByText("0%")).toBeTruthy();
    expect(within(tile("PR pass rate")).getByText(/0 of 1 closed PRs/)).toBeTruthy();
    expect(within(tile("Devops")).getByText("2")).toBeTruthy();
    expect(within(tile("HELPMEE")).getByText("1")).toBeTruthy();
    const days = within(screen.getByRole("list", { name: "Per day, last 7 days" })).getAllByRole("listitem");
    expect(days).toHaveLength(7);
  });

  it("Enter or a click on a project row opens its thread", async () => {
    const { WorkContent } = await import("@/components/work-mode/views");
    render(await WorkContent({ selected: null }));
    fireEvent.keyDown(screen.getByRole("row", { name: "acme/api: open thread" }), { key: "Enter" });
    expect(h.push).toHaveBeenCalledWith("/ops/work-mode/work/acme~api");
    fireEvent.click(screen.getByRole("row", { name: "acme/web: open thread" }));
    expect(h.push).toHaveBeenLastCalledWith("/ops/work-mode/work/acme~web");
  });

  it("pending owner questions render with an answer box and leave the list once answered", async () => {
    const { WorkContent } = await import("@/components/work-mode/views");
    render(await WorkContent({ selected: null }));
    const list = screen.getByRole("list", { name: "Pending questions" });
    expect(within(list).getByText("Keep the old route?")).toBeTruthy();
    fireEvent.change(within(list).getByPlaceholderText("Your answer"), { target: { value: "Yes" } });
    fireEvent.click(within(list).getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.queryByText("Keep the old route?")).toBeNull());
    expect(answered).toEqual(["Yes"]);
  });

  it("a selected project shows its jobs, and the panel shows only its questions", async () => {
    const { WorkContent, PanelExtras } = await import("@/components/work-mode/views");
    render(await WorkContent({ selected: "acme/api" }));
    expect(screen.getByRole("list", { name: "Jobs in acme/api" }).textContent).toContain("Fix login");
    expect(screen.getByRole("row", { name: "acme/api: open thread" }).getAttribute("aria-current")).toBe("true");
    cleanup();
    render(await PanelExtras({ lane: "work", project: "acme/web" }));
    expect(screen.getByText("No questions waiting on this project.")).toBeTruthy();
  });

  it("the nav badge counts pending owner questions; answering resets the cached hub round", async () => {
    const { QuestionsBadge } = await import("@/components/work-mode/views");
    const el = await QuestionsBadge();
    render(<>{el}</>);
    expect(screen.getByText("1")).toBeTruthy();
    const calls = () => (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    const before = calls();
    await QuestionsBadge();
    expect(calls()).toBe(before);
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    // the hub answers the question with the job
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(JOBS[0]), { status: 200, headers: { "content-type": "application/json" } }));
    const res = await POST(new Request("https://planner.example.com/api/ops/questions/q1/answer", { method: "POST", headers: { origin: "https://planner.example.com", "content-type": "application/json" }, body: JSON.stringify({ answer: "Yes" }) }), { params: Promise.resolve({ id: "q1" }) });
    expect(res.status).toBe(200);
    const after = calls();
    await QuestionsBadge();
    expect(calls()).toBeGreaterThan(after);
  });

  it("a malformed project segment is a 404", async () => {
    const { default: Page } = await import("@/app/(work-mode)/ops/work-mode/work/[repo]/page");
    await expect(Page({ params: Promise.resolve({ repo: "..~x" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
