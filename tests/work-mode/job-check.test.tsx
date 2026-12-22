// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobCheckStatus } from "@ops-hub/client";
import { T0, T1, T2, check, settled, todo } from "../fixtures/checks";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/job/j1", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => auth.user }));
import { GET } from "@/app/api/ops/console/jobs/[id]/check/route";
import { JobPane } from "@/components/work-mode/job-pane";
import { jobView } from "@/lib/ops/work-mode-board";

const job = (over: Record<string, unknown> = {}) => jobView({
  id: "j1", lane: "work", repo: "acme/api", path: ".", title: "Job j1", prompt: "P", idempotency_key: "k", state: "done",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], handoff: null, ...over,
} as unknown as Job);

const status = (o: Partial<JobCheckStatus> = {}): JobCheckStatus => ({ job_id: "j1", checked: false, current: null, history: [], fixes: [], todos: [], ...o });
let hub: { body: JobCheckStatus } | { status: number };
let hubReads: number;
let jobNow: ReturnType<typeof job>;

beforeEach(() => {
  auth.user = { id: "owner" };
  hubReads = 0;
  jobNow = job();
  hub = { body: status() };
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const url = String(u);
    if (url === "/api/ops/console/jobs/j1/check") return GET(new Request("https://app.test" + url), { params: Promise.resolve({ id: "j1" }) });
    if (url === "/api/ops/console/jobs/j1") return Response.json(jobNow);
    if (url === "https://hub.test/v1/jobs/j1/check") {
      hubReads += 1;
      return "body" in hub ? Response.json(hub.body) : Response.json({ error: hub.status === 404 ? "not_found" : "boom", detail: "" }, { status: hub.status });
    }
    return Response.json({ proofs: [] });
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const show = () => render(<JobPane initial={jobNow} />);
const section = () => screen.findByRole("region", { name: "Taskmaster check" });
const header = () => within(screen.getByRole("heading", { level: 1 }).closest("header")!);
const TEXT = "Checked by Taskmaster";

describe("the job page's last check", () => {
  it("a confirmed finish has the mark, the outcome, its time, the versions and each item with its proof", async () => {
    const last = settled("j1", "confirmed");
    last.items.push({ title: "Old browsers", kind: "check", status: "skip", where: "copy" });
    hub = { body: status({ checked: true, current: last, history: [last] }) };
    show();
    const s = within(await section());
    await waitFor(() => expect(header().getByText(TEXT)).toBeTruthy());
    expect(header().getByText("done").textContent).toBe("done");
    expect(s.getByText("Everything it tested works.")).toBeTruthy();
    expect(s.getByText("Dec 16, 12:00 PM")).toBeTruthy();
    expect(s.getByText(/acme\/api/).textContent).toBe("acme/api abc1234");
    const items = within(s.getByRole("list", { name: "Tested" }));
    const row = (title: string) => items.getByText(title).closest("li")!.textContent;
    expect(row("Sign in works")).toMatch(/pass.*live.*npx playwright test sign-in.*exit 0.*1 passed/);
    expect(row("The report opens")).toMatch(/pass.*copy of the live build.*src\/report\.ts:12/);
    expect(row("Old browsers")).toMatch(/skip.*copy of the live build/);
  });

  it("problems: no mark, failed items, fix jobs and to-dos as links, and the earlier checks", async () => {
    const last = settled("j1", "problems", { round: 2, settled_at: T2 });
    const first = settled("j1", "cannot_verify", { reason: "The preview was down" });
    hub = { body: status({
      current: last, history: [last, first],
      fixes: [{ check_id: last.id, fix_job_id: "fix-1", fingerprint: "fp", created: true, created_at: T2, title: "Repair the report", state: "building" }],
      todos: [todo("t1", "j1", { title: "Turn on alerts" })],
    }) };
    show();
    const s = within(await section());
    expect(await s.findByText("It found problems.")).toBeTruthy();
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(s.getByText("The report opens").closest("li")!.textContent).toContain("fail");
    expect(s.getByRole("link", { name: "Repair the report" }).getAttribute("href")).toBe("/ops/work-mode/job/fix-1");
    expect(s.getByRole("link", { name: "Turn on alerts" }).getAttribute("href")).toBe("/ops/work-mode/checks?lane=work#todo-t1");
    const earlier = within(s.getByRole("list", { name: "Earlier checks" }));
    expect(earlier.getAllByRole("listitem")).toHaveLength(1);
    expect(earlier.getByRole("listitem").textContent).toMatch(/It could not test this job\..*Dec 16, 12:00 PM.*The preview was down/);
  });

  it("a check that is running now is named above the last result", async () => {
    const now = check("j1", { round: 2, state: "checking", claimed_at: T2, settled_at: null });
    const last = settled("j1", "problems");
    hub = { body: status({ current: now, history: [now, last] }) };
    show();
    const s = within(await section());
    expect(await s.findByText(/It is testing this job now/)).toBeTruthy();
    expect(s.getByText("It found problems.")).toBeTruthy();
    expect(s.queryByRole("list", { name: "Earlier checks" })).toBeNull();
  });

  it("says when no check exists yet", async () => {
    show();
    expect(await within(await section()).findByText("The Taskmaster has not looked at this job yet.")).toBeTruthy();
  });

  it("shows a script link and markup from a check as plain text", async () => {
    const last = settled("j1", "problems", { reason: "<b>bold</b>", items: [
      { title: "Bad link", kind: "check", status: "fail", where: "live", proof: [{ kind: "link", url: "javascript:alert(1)" }, { kind: "link", url: "https://ok.test/run" }] },
    ] });
    hub = { body: status({ current: last, history: [last] }) };
    show();
    const s = within(await section());
    expect((await s.findByText("javascript:alert(1)")).closest("a")).toBeNull();
    expect(s.getByRole("link", { name: "https://ok.test/run" })).toBeTruthy();
    expect(s.getByText("<b>bold</b>")).toBeTruthy();
  });

  it("says it is loading", async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((u: string) => (u.endsWith("/check") ? new Promise<Response>((done) => { answer = done; }) : Promise.resolve(Response.json({ proofs: [] })))));
    show();
    expect(within(await section()).getByRole("status").textContent).toBe("Loading the last check…");
    await act(async () => answer(Response.json({ error: "not_found" }, { status: 404 })));
  });

  it("a failed read says so, retries, and keeps the last data", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    hub = { status: 500 };
    show();
    const s = within(await section());
    expect((await s.findByRole("alert")).textContent).toContain("Failed: boom");
    const last = settled("j1", "confirmed");
    hub = { body: status({ checked: true, current: last, history: [last] }) };
    fireEvent.click(s.getByRole("button", { name: "Retry" }));
    expect(await s.findByText("Everything it tested works.")).toBeTruthy();
    expect(s.queryByRole("alert")).toBeNull();
    hub = { status: 500 };
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(s.getByRole("alert")).toBeTruthy();
    expect(s.getByText("Everything it tested works.")).toBeTruthy();
  });

  it("shows nothing with a hub that has no checks", async () => {
    hub = { status: 404 };
    show();
    await waitFor(() => expect(hubReads).toBe(1));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Taskmaster check" })).toBeNull());
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("its reads", () => {
  it("none for a job that is not done", async () => {
    jobNow = job({ state: "building" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show();
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect(hubReads).toBe(0);
    expect(screen.queryByRole("region", { name: "Taskmaster check" })).toBeNull();
  });

  it("one at load and one every 120 s, none while the tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show();
    await act(() => vi.advanceTimersByTimeAsync(100_000));
    expect(hubReads).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(25_000));
    expect(hubReads).toBe(2);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(() => vi.advanceTimersByTimeAsync(600_000));
    expect(hubReads).toBe(2);
  });

  it("a reopened job loses the mark at once, also when it finishes again and the next read fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const last = settled("j1", "confirmed");
    hub = { body: status({ checked: true, current: last, history: [last] }) };
    show();
    await waitFor(() => expect(header().getByText(TEXT)).toBeTruthy());
    jobNow = job({ state: "building" });
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(screen.queryByText(TEXT)).toBeNull();
    hub = { status: 500 };
    jobNow = job({ state: "done" });
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(header().getByText("done")).toBeTruthy();
    expect(screen.queryByText(TEXT)).toBeNull();
  });
});

describe("GET /api/ops/console/jobs/:id/check", () => {
  const get = () => GET(new Request("https://app.test/x"), { params: Promise.resolve({ id: "j1" }) });

  it("needs a session", async () => {
    auth.user = new Response(null, { status: 401 });
    expect((await get()).status).toBe(401);
    expect(hubReads).toBe(0);
  });

  it("sends only the fields the page shows", async () => {
    const last = settled("j1", "confirmed", { job_closed_at: T0, settled_at: T1 });
    hub = { body: status({ checked: true, current: last, history: [last], todos: [todo("t1", "j1")] }) };
    const text = await (await get()).text();
    expect(text).toContain("Sign in works");
    for (const hidden of ["dev-secret-name", "device_id", "fingerprint", "created_by"]) expect(text).not.toContain(hidden);
  });
});
