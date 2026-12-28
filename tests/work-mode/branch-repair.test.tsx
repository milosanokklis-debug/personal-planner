// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { BranchRepair, Job } from "@ops-hub/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string }, refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/job/j1", useRouter: () => ({ refresh: h.refresh, push() {}, replace() {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { HelpmeePanel } from "@/components/ops/helpmee-panel";
import { BranchRepairs } from "@/components/work-mode/branch-repair";
import { JobPane } from "@/components/work-mode/job-pane";
import { getDb, migrate } from "@/lib/db";
import { loadBranchRepairs } from "@/lib/ops/branch-repairs";
import { jobView } from "@/lib/ops/work-mode-board";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret", LOCAL_USER_EMAIL: "owner@x.test" };
const TIP = "a1".repeat(20), TARGET = "b2".repeat(20), MIDDLE = "c3".repeat(20);
const repair = (over: Partial<BranchRepair> = {}): BranchRepair => ({
  id: "r1", job_id: "j1", repo: "acme/api", branch: "ops/j1", tip: TIP, target: TARGET, why: "a made-up key was committed", state: "open", note: null,
  commits: [{ sha: TIP, subject: "remove the key" }, { sha: MIDDLE, subject: "add the config" }], created_at: "2026-12-27T10:00:00Z", updated_at: "2026-12-27T10:00:00Z", ...over,
});

let calls: { method: string; path: string; body: unknown }[];
/** What the next request gets, from the planner route (component tests) or the hub (route tests). */
let answer: (method: string, path: string) => Response;

beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});
beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = { id: "owner" };
  h.refresh.mockClear();
  calls = [];
  answer = () => Response.json(repair());
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const url = new URL(String(u), ORIGIN);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer(method, url.pathname);
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("/api/ops/branch-repairs/:id", () => {
  const route = () => import("@/app/api/ops/branch-repairs/[id]/route");
  const ctx = { params: Promise.resolve({ id: "r1" }) };
  const post = async (body: unknown, origin = ORIGIN) =>
    (await route()).POST(new Request(`${ORIGIN}/api/ops/branch-repairs/r1`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }), ctx);
  const get = async () => (await route()).GET(new Request(`${ORIGIN}/api/ops/branch-repairs/r1`, { headers: { origin: ORIGIN } }), ctx);

  it("approve sends the shown tip and target to the hub, decline sends nothing", async () => {
    expect((await post({ tip: TIP, target: TARGET })).status).toBe(200);
    expect((await post({ decline: true })).status).toBe(200);
    expect(calls).toEqual([
      { method: "POST", path: "/v1/branch-repairs/r1/approve", body: { tip: TIP, target: TARGET } },
      { method: "POST", path: "/v1/branch-repairs/r1/decline", body: {} },
    ]);
  });

  it("GET reads the repair", async () => {
    expect(await (await get()).json()).toEqual(repair());
    expect(calls).toEqual([{ method: "GET", path: "/v1/branch-repairs/r1", body: undefined }]);
  });

  it.each([
    ["a signed-in person who is not the owner", () => { h.user = { id: "guest" }; }, ORIGIN, 403],
    ["nobody signed in", () => { h.user = null; }, ORIGIN, 401],
    ["another site", () => {}, "https://evil.example", 403],
  ])("%s is refused with no hub call", async (_who, set, origin, status) => {
    set();
    expect((await post({ tip: TIP, target: TARGET }, origin)).status).toBe(status);
    expect((await post({ decline: true }, origin)).status).toBe(status);
    if (origin === ORIGIN) expect((await get()).status).toBe(status);
    expect(calls).toEqual([]);
  });

  it.each([[{}], [{ tip: TIP }], [{ tip: "main", target: TARGET }], [{ tip: TIP, target: TARGET, branch: "main" }], [{ decline: false }], [{ decline: true, tip: TIP }]])("body %j is a 400 with no hub call", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("loadBranchRepairs", () => {
  it("reads the job's repairs, and none from a hub that does not know them", async () => {
    answer = () => Response.json([repair()]);
    expect(await loadBranchRepairs("j1")).toEqual([repair()]);
    expect(calls[0].path).toBe("/v1/jobs/j1/branch-repairs");
    answer = () => Response.json({ error: "not_found" }, { status: 404 });
    expect(await loadBranchRepairs("j1")).toEqual([]);
  });
});

describe("the branch repair card", () => {
  const show = (over: Partial<BranchRepair> = {}, isOwner = true) => render(<BranchRepairs repairs={[repair(over)]} isOwner={isOwner} />);
  const MOVE = { name: "Move the branch back" }, NO = { name: "Don't do it" };

  it("shows the repo, the branch, both commits, what would go and why", () => {
    show();
    const card = screen.getByRole("region", { name: "Branch repair" });
    for (const t of ["acme/api", "ops/j1", TIP.slice(0, 12), TARGET.slice(0, 12), "a made-up key was committed"]) expect(card.textContent).toContain(t);
    const gone = within(screen.getByRole("list", { name: "Commits that go" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(gone).toHaveLength(2);
    expect(gone[0]).toContain("remove the key");
    expect(gone[1]).toContain("add the config");
    expect(card.textContent).toContain("does not erase");
  });

  it("the button sends the shown tip and target, then the card follows the repair until it is done", async () => {
    vi.useFakeTimers();
    show();
    answer = (m) => Response.json(repair(m === "POST" ? { state: "running", updated_at: "2026-12-27T10:01:00Z" } : { state: "done", note: "the branch moved from a1 to b2", updated_at: "2026-12-27T10:02:00Z" }));
    fireEvent.click(screen.getByRole("button", MOVE));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(calls).toEqual([{ method: "POST", path: "/api/ops/branch-repairs/r1", body: { tip: TIP, target: TARGET } }]);
    expect(screen.getByRole("status").textContent).toContain("Moving");
    expect(screen.queryByRole("button")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByRole("status").textContent).toContain("the branch moved from a1 to b2");
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(calls).toHaveLength(2);
  });

  it("Don't do it declines", async () => {
    show();
    answer = () => Response.json(repair({ state: "declined", updated_at: "2026-12-27T10:01:00Z" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", NO)); });
    expect(calls[0].body).toEqual({ decline: true });
    expect(screen.getByRole("status").textContent).toContain("You said no");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a failed repair shows the reason and can be tried again", async () => {
    show({ state: "failed", note: "GitHub refused the push" });
    expect(screen.getByRole("alert").textContent).toContain("GitHub refused the push");
    answer = () => Response.json(repair({ state: "running", updated_at: "2026-12-27T10:01:00Z" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(calls[0].body).toEqual({ tip: TIP, target: TARGET });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an outdated repair says that nothing moved", () => {
    show({ state: "outdated", note: "the branch is at d4d4d4d4d4d4 now" });
    expect(screen.getByRole("status").textContent).toContain("the branch is at d4d4d4d4d4d4 now");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["busy", 409, "Try again in a few minutes"],
    ["bad_state", 409, "Reload the page"],
    ["job_done", 409, "The job is done"],
    ["not_found", 404, "Not available yet"],
  ])("a %s refusal is said in words and leaves the buttons", async (error, status, words) => {
    show();
    answer = () => Response.json({ error }, { status });
    await act(async () => { fireEvent.click(screen.getByRole("button", MOVE)); });
    expect(screen.getByRole("alert").textContent).toContain(words);
    expect((screen.getByRole("button", MOVE) as HTMLButtonElement).disabled).toBe(false);
  });

  it("someone who is not the owner sees the card without buttons", () => {
    show({}, false);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("region", { name: "Branch repair" }).textContent).toContain("Only the owner");
  });

  it("no repairs, no card", () => {
    render(<BranchRepairs repairs={[]} isOwner />);
    expect(screen.queryByRole("region")).toBeNull();
  });
});

describe("a helpmee links to the place where the owner finishes it", () => {
  const job = (reason: string, set_by = "device:d-1"): Job => ({
    id: "j1", lane: "personal", repo: "acme/api", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "building", lease_expires_at: null, attempts: 0, pr_url: null, note: null,
    questions: [], flow: "v3", progress: [], flags: [{ id: "f1", job_id: "j1", kind: "helpmee", reason, set_by, set_at: "2026-12-27T10:00:00Z", cleared_at: null, cleared_by: null }],
  }) as unknown as Job;
  const CASES = [
    ["branch repair acme/api: a key was committed", "/ops/work-mode/job/j1#branch-repair"],
    ["connection claude.ai Figma: sign in", "/ops/work-mode/connections?lane=personal&device=d-1&name=claude.ai+Figma"],
    ["connection canvas:uni: sign in", "/ops/work-mode/connections?lane=personal&device=d-1&name=canvas%3Auni"],
  ];

  it.each(CASES)("%s", (reason, href) => {
    render(<HelpmeePanel jobs={[job(reason)]} />);
    expect(screen.getByRole("link", { name: reason }).getAttribute("href")).toBe(href);
    cleanup();
    render(<JobPane initial={jobView(job(reason))} />);
    expect(screen.getByRole("link", { name: new RegExp(reason) }).getAttribute("href")).toBe(href);
  });

  it.each(["pay the invoice", "the branch repair failed", "connection needed: figma https://mcp.figma.com: designs"])("%s stays plain text", (reason) => {
    render(<HelpmeePanel jobs={[job(reason)]} />);
    render(<JobPane initial={jobView(job(reason))} />);
    expect(screen.queryByRole("link", { name: new RegExp(reason) })).toBeNull();
    expect(screen.getAllByText(new RegExp(reason))).toHaveLength(2);
  });

  it("the job page shows the card, and asks for a new one when a repair is filed while it is open", async () => {
    vi.useFakeTimers();
    const plain = job("pay the invoice");
    render(<JobPane initial={jobView(plain)} repairs={[repair()]} isOwner />);
    expect(screen.getByRole("button", { name: "Move the branch back" })).toBeTruthy();
    answer = (_m, path) => (path === "/api/ops/console/jobs/j1" ? Response.json(jobView(job("branch repair acme/api: a key was committed"))) : Response.json({}, { status: 404 }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });
});
