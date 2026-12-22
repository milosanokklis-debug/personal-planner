// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { T1, T2, check, closedJob, settled, todo } from "../fixtures/checks";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/checks", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
const auth = vi.hoisted(() => ({ user: { id: "owner" } as unknown, page: vi.fn(async () => ({ id: "owner" })) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: auth.page, requireApiUser: async () => auth.user }));
import ChecksPage from "@/app/(work-mode)/ops/work-mode/checks/page";
import ConciergePage from "@/app/(work-mode)/ops/work-mode/concierge/page";
import { GET } from "@/app/api/ops/checks/route";
import { GET as GET_JOB } from "@/app/api/ops/console/jobs/[id]/check/route";
import { clearLaneMarks } from "@/lib/ops/checks";

type Hub = { checks: ReturnType<typeof check>[]; todos: unknown[]; daily: number; status: number };
let hub: Hub;
let hubReads: string[];
let jobReads: string[];

beforeEach(() => {
  auth.user = { id: "owner" };
  auth.page.mockClear();
  hubReads = [];
  jobReads = [];
  hub = { checks: [], todos: [], daily: 24, status: 200 };
  clearLaneMarks();
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const url = new URL(String(u), "https://app.test");
    if (url.pathname === "/api/ops/checks") return GET(new Request(url));
    const own = /^\/api\/ops\/console\/jobs\/([^/]+)\/check$/.exec(url.pathname);
    if (own) return GET_JOB(new Request(url), { params: Promise.resolve({ id: own[1] }) });
    if (url.origin !== "https://hub.test") return Response.json({}, { status: 503 });
    const path = url.pathname.replace("/v1", "");
    hubReads.push(path);
    const ofJob = /^\/jobs\/([^/]+)\/check$/.exec(path);
    if (ofJob) {
      jobReads.push(ofJob[1]);
      const last = hub.checks.find((c) => c.job_id === ofJob[1])!;
      const fix = (check_id: string, id: string) => ({ check_id, fix_job_id: id, fingerprint: "fp", created: true, created_at: T1, title: `Repair ${id}`, state: "building" });
      return Response.json({ job_id: ofJob[1], checked: false, current: last, history: [last], fixes: [fix(last.id, `fix-${ofJob[1]}`), fix("chk-older", "old-fix")], todos: [] });
    }
    if (/^\/(checks|owner-todos)$/.test(path) && hub.status !== 200) return Response.json({ error: hub.status === 404 ? "not_found" : "boom", detail: "" }, { status: hub.status });
    if (path === "/checks") return Response.json({ checks: hub.checks });
    if (path === "/owner-todos") return Response.json({ todos: hub.todos });
    if (path === "/settings") return Response.json({ taskmaster_daily: hub.daily });
    if (path === "/jobs/closed") return Response.json({ jobs: hub.checks.map((c) => closedJob(c.job_id)), next_cursor: null });
    return Response.json([]);
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const open = async () => render(await ChecksPage({ searchParams: Promise.resolve({ lane: "work" }) }));
const group = (name: string) => within(screen.getByRole("region", { name }));
/** jsdom does not open a details element on a click on its summary. */
const openRow = (name: string, title: string) => {
  const details = group(name).getByRole("link", { name: title }).closest("li")!.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  return within(details);
};
const GROUP_NAMES = ["Waiting", "Being checked", "With problems", "Waits for you", "Cannot verify", "Checked"];

describe("the Finished jobs page", () => {
  it("checks the session before it reads the hub", async () => {
    auth.page.mockRejectedValueOnce(new Error("redirect"));
    await expect(open()).rejects.toThrow("redirect");
    expect(hubReads).toEqual([]);
  });

  it("shows each group with its count and its jobs", async () => {
    hub.checks = [
      check("w1", { state: "waiting", reason: "The deploy is still running" }), check("w2", { state: "waiting" }), check("c1", { state: "checking", claimed_at: T2 }),
      settled("p1", "problems"), settled("y1", "waits_owner"), settled("n1", "cannot_verify", { reason: "No test login" }), settled("ok", "confirmed"),
    ];
    hub.todos = [todo("t1", "y1", { title: "Turn on alerts" }), todo("t2", "y1", { title: "Old step", state: "done" }), todo("t3", "other", { title: "Another job's step" })];
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Finished jobs");
    expect(GROUP_NAMES.map((n) => group(n).getByRole("heading", { level: 2 }).textContent)).toEqual(["Waiting 2", "Being checked 1", "With problems 1", "Waits for you 1", "Cannot verify 1", "Checked 1"]);
    expect(GROUP_NAMES.map((n) => group(n).getAllByRole("link", { name: /^Job / }).map((a) => a.getAttribute("href")!.split("/").pop()))).toEqual([["w1", "w2"], ["c1"], ["p1"], ["y1"], ["n1"], ["ok"]]);
    expect(group("Waiting").getByText("The deploy is still running")).toBeTruthy();
    expect(group("Cannot verify").getByText("No test login")).toBeTruthy();
    expect(group("Being checked").getByText("Dec 17, 12:00 PM")).toBeTruthy();
    expect(group("Waits for you").getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Job y1", "/ops/work-mode/job/y1"], ["Turn on alerts", "/ops/work-mode/checks?lane=work#todo-t1"]]);
  });

  it("opens a row to what was tested, where, and the versions", async () => {
    hub.checks = [settled("ok", "confirmed")];
    await open();
    const row = openRow("Checked", "Job ok");
    expect(row.getByRole("list", { name: "Tested" }).textContent).toMatch(/pass.*Sign in works.*live.*pass.*The report opens.*copy of the live build/);
    expect(row.getByText("acme/api abc1234")).toBeTruthy();
    expect(group("Checked").getByText("Dec 16, 12:00 PM")).toBeTruthy();
    expect(jobReads).toEqual([]);
  });

  it("a problem's row reads its fix jobs once, when opened, and lists this check's only", async () => {
    hub.checks = [settled("p1", "problems"), settled("p2", "problems")];
    await open();
    expect(jobReads).toEqual([]);
    const row = openRow("With problems", "Job p1");
    expect((await row.findByRole("link", { name: "Repair fix-p1" })).getAttribute("href")).toBe("/ops/work-mode/job/fix-p1");
    expect(row.queryByText("Repair old-fix")).toBeNull();
    openRow("With problems", "Job p1");
    expect(jobReads).toEqual(["p1"]);
  });

  it("reads the fix jobs of the first 20 problems only; a further row links to the job", async () => {
    hub.checks = Array.from({ length: 22 }, (_, i) => settled(`p${i}`, "problems"));
    await open();
    for (let i = 0; i < 22; i++) openRow("With problems", `Job p${i}`);
    await screen.findByRole("link", { name: "Repair fix-p19" });
    expect(jobReads).toHaveLength(20);
    const last = within(group("With problems").getByRole("link", { name: "Job p21" }).closest("li")!);
    expect(last.getByRole("link", { name: "Fix jobs of Job p21" }).getAttribute("href")).toBe("/ops/work-mode/job/p21");
  });

  it("says when there is nothing to check", async () => {
    await open();
    expect(screen.getByText("No finished job is waiting for a check.")).toBeTruthy();
  });

  it("says the Taskmaster is off and how to turn it on, and still shows the jobs", async () => {
    hub.daily = 0;
    hub.checks = [check("w1", { state: "waiting" })];
    await open();
    expect(screen.getByText(/The Taskmaster is off/).textContent).toMatch(/taskmaster_daily.*above 0/);
    expect(group("Waiting").getByRole("link", { name: "Job w1" })).toBeTruthy();
    cleanup();
    hub.daily = 24;
    await open();
    expect(screen.queryByText(/The Taskmaster is off/)).toBeNull();
  });

  it("shows the hub notice with a retry that brings the jobs, and a later failure keeps them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    hub.status = 500;
    hub.checks = [settled("ok", "confirmed")];
    await open();
    expect(screen.getByRole("alert").textContent).toContain("The hub answered with an error.");
    expect(screen.queryByText("No finished job is waiting for a check.")).toBeNull();
    hub.status = 200;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Job ok" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    hub.status = 500;
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Job ok" })).toBeTruthy();
  });

  it("reads the lane again every 120 s, never while the tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    hubReads = [];
    await act(() => vi.advanceTimersByTimeAsync(110_000));
    expect(hubReads).toEqual([]);
    hub.checks = [check("w1", { state: "waiting" })];
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(hubReads.sort()).toEqual(["/checks", "/owner-todos", "/settings"]);
    expect(screen.getByRole("link", { name: "Job w1" })).toBeTruthy();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(() => vi.advanceTimersByTimeAsync(900_000));
    expect(hubReads).toHaveLength(3);
  });
});

describe("the Checks item in the rail", () => {
  it("opens this page, on the lane and above the lanes", async () => {
    await open();
    const item = screen.getAllByRole("link", { name: /^Checks/ })[0];
    expect([item.getAttribute("href"), item.getAttribute("aria-current")]).toEqual(["/ops/work-mode/checks?lane=work", "page"]);
    cleanup();
    render(await ConciergePage());
    expect(screen.getAllByRole("link", { name: /^Checks/ })[0].getAttribute("href")).toBe("/ops/work-mode/checks");
  });

  it("is not there with a hub that has no checks, and the page shows no error", async () => {
    hub.status = 404;
    await open();
    expect(screen.queryByRole("link", { name: /^Checks/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    for (const n of GROUP_NAMES) expect(screen.queryByRole("region", { name: n })).toBeNull();
    clearLaneMarks();
    cleanup();
    render(await ConciergePage());
    expect(screen.queryByRole("link", { name: /^Checks/ })).toBeNull();
  });
});

describe("GET /api/ops/checks", () => {
  const get = (q: string) => GET(new Request(`https://app.test/api/ops/checks${q}`));

  it("needs a session and a known lane", async () => {
    expect((await get("?lane=nope")).status).toBe(400);
    auth.user = new Response(null, { status: 401 });
    expect((await get("?lane=work")).status).toBe(401);
    expect(hubReads).toEqual([]);
  });

  it("answers 404 for an older hub", async () => {
    hub.status = 404;
    expect((await get("?lane=work")).status).toBe(404);
    await waitFor(() => expect(hubReads).toContain("/checks"));
  });
});
