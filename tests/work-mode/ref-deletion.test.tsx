// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { BranchRepair, Job, RefDeletion } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/job/j1", useRouter: () => ({ refresh: h.refresh, push() {}, replace() {} }), useSearchParams: () => new URLSearchParams() }));

import { HelpmeePanel } from "@/components/ops/helpmee-panel";
import { BranchRepairs } from "@/components/work-mode/branch-repair";
import { JobPane } from "@/components/work-mode/job-pane";
import { jobView } from "@/lib/ops/work-mode-board";

const TIP = "a1".repeat(20), REF = "refs/heads/ops/j1", TAG = "refs/tags/deleted/ops/old/2026-12-27";
const WARNING = "GitHub may still show this commit to anyone who has its exact link. If it holds a password or key, replace that too.";
const deletion = (over: Partial<RefDeletion> = {}): RefDeletion => ({
  id: "d1", kind: "delete", job_id: "j1", repo: "acme/api", ref: REF, tip: TIP, commit: TIP, others: ["refs/pull/7/head", "refs/tags/v1"], others_total: 2,
  pull: "https://github.com/acme/api/pull/7", commit_count: 3, commit_date: "2026-12-26T15:00:00Z", why: "It holds a made-up address", device_name: "agent@hubbox",
  state: "open", note: null, backup_path: null, backup_sha256: null, deleted_at: null, lost: false, created_at: "2026-12-27T10:00:00Z", updated_at: "2026-12-27T10:00:00Z", ...over,
});
const DONE = { state: "done", note: "deleted at a1a1a1a1a1a1 after a checked backup", backup_path: "/home/agent/.local/state/opsctl-hub/ref-backups/d1.bundle", backup_sha256: "0".repeat(64), deleted_at: "2026-12-27T10:02:00Z", updated_at: "2026-12-27T10:02:00Z" } as const;

let calls: { method: string; path: string; body: unknown }[];
let answer: (method: string, path: string) => Response;
beforeEach(() => {
  h.refresh.mockClear();
  calls = [];
  answer = () => Response.json(deletion());
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET", path = new URL(String(u), "https://planner.example.com").pathname;
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer(method, path);
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (over: Partial<RefDeletion> = {}, isOwner = true) => render(<BranchRepairs repairs={[deletion(over)]} isOwner={isOwner} />);
const card = () => screen.getByRole("region", { name: "Delete from GitHub" });
const BUTTON = { name: "Delete branch ops/j1" };

describe("the deletion card", () => {
  it("shows what goes, what stays behind, where the backup goes, and the warning", () => {
    show();
    for (const t of ["acme/api", "Branch", "ops/j1", TIP, "3", "Dec 26, 2026", "It holds a made-up address", "agent@hubbox", WARNING]) expect(card().textContent).toContain(t);
    expect(within(screen.getByRole("list", { name: "Other refs with this commit" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["refs/pull/7/head", "refs/tags/v1"]);
    expect(card().textContent).toContain("closes its open pull request");
    expect(screen.getByRole("link", { name: "acme/api#7" }).getAttribute("href")).toBe("https://github.com/acme/api/pull/7");
  });

  it("a tag has its own words, and nothing is said of a pull request or other refs it does not have", () => {
    show({ ref: TAG, pull: null, others: [], others_total: 0 });
    expect(screen.getByRole("button", { name: "Delete tag deleted/ops/old/2026-12-27" })).toBeTruthy();
    expect(card().textContent).toContain("Backup tag");
    expect(card().textContent).toContain("No other branch, tag or pull request holds this commit.");
    expect(card().textContent).not.toContain("closes its open pull request");
    expect(screen.queryByRole("list", { name: "Other refs with this commit" })).toBeNull();
  });

  it("a cut list says how many more there are", () => {
    show({ others_total: 9 });
    expect(card().textContent).toContain("Other refs with this commit (9)");
    expect(card().textContent).toContain("and 7 more");
  });

  it("one press sends one approval of the shown ref, then the card follows it until it is done", async () => {
    vi.useFakeTimers();
    show();
    answer = (m) => Response.json(deletion(m === "POST" ? { state: "running", updated_at: "2026-12-27T10:01:00Z" } : DONE));
    const button = screen.getByRole("button", BUTTON);
    fireEvent.click(button);
    fireEvent.click(button);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(calls).toEqual([{ method: "POST", path: "/api/ops/branch-repairs/d1", body: { ref: REF, tip: TIP, commit: TIP } }]);
    expect(screen.getByRole("status").textContent).toContain("Making the backup");
    expect(screen.queryByRole("button")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    const said = screen.getByRole("status").textContent;
    for (const t of ["ops/j1", "Dec 27", "agent@hubbox", DONE.backup_path]) expect(said).toContain(t);
    expect(card().textContent).toContain(WARNING);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(calls).toHaveLength(2);
  });

  it("Don't do it declines", async () => {
    show();
    answer = () => Response.json(deletion({ state: "declined", updated_at: "2026-12-27T10:01:00Z" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Don't do it" })); });
    expect(calls[0].body).toEqual({ decline: true });
    expect(screen.getByRole("status").textContent).toContain("You said no");
  });

  it.each([["failed", "GitHub refused the deletion"], ["outdated", "it is at d4d4d4d4d4d4 now"]] as const)("%s shows the reason and cannot be approved again", (state, note) => {
    show({ state, note });
    expect(card().textContent).toContain(note);
    expect(card().textContent).toContain("asks you again if it is still needed");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a deletion the device never answered can only be let go", async () => {
    show({ state: "failed", lost: true, note: "the device did not answer in time" });
    expect(screen.getByRole("alert").textContent).toContain("may have happened");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    answer = () => Response.json(deletion({ state: "failed", note: "the device did not answer in time", updated_at: "2026-12-27T10:01:00Z" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Go on without it" })); });
    expect(calls[0].body).toEqual({ decline: true });
    expect(screen.queryByRole("button")).toBeNull();
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("someone who is not the owner sees no button", () => {
    show({}, false);
    expect(screen.queryByRole("button")).toBeNull();
    expect(card().textContent).toContain("Only the owner");
  });

  // Job 1ff85a05, hub v3.112: the owner told his lane console to approve it.
  const APPROVAL = { via: "console", words: "yes, delete <b>that</b> branch", terminal: 1, turn_id: "t1", message_seq: 7, at: "2026-12-27T10:01:00Z" } as const;
  const said = () => screen.queryByText(/Approved through the lane console/);

  it.each([
    ["running", {}], ["done", DONE], ["failed", { note: "GitHub refused the deletion" }],
    ["failed", { lost: true, note: "the device did not answer in time" }], ["outdated", { note: "it is at d4d4d4d4d4d4 now" }],
  ] as const)("%s names an approval through the lane console, with the time and the owner's words as plain text", (state, over) => {
    show({ ...over, state, approval: APPROVAL });
    expect(said()?.textContent).toContain("Dec 27, 2026");
    const quote = card().querySelector("blockquote")!;
    expect(quote.textContent).toBe("“yes, delete <b>that</b> branch”");
    expect(quote.children).toHaveLength(0);
  });

  it.each([["null", { approval: null }], ["missing (an older hub)", {}]])("nothing is said of the console when approval is %s", (_name, over) => {
    show({ ...DONE, ...over });
    expect(said()).toBeNull();
    expect(card().querySelector("blockquote")).toBeNull();
  });

  it("a branch repair keeps its own card beside it", () => {
    const move: BranchRepair = { id: "r1", kind: "move", job_id: "j1", repo: "acme/api", branch: "ops/j1", tip: TIP, target: "b2".repeat(20), why: "w", state: "open", note: null, commits: [], created_at: "2026-12-27T10:00:00Z", updated_at: "2026-12-27T10:00:00Z" };
    render(<BranchRepairs repairs={[move, deletion()]} isOwner />);
    expect(within(screen.getByRole("region", { name: "Branch repair" })).getByRole("button", { name: "Move the branch back" })).toBeTruthy();
    expect(within(card()).getByRole("button", BUTTON)).toBeTruthy();
  });
});

describe("the helpmee of a deletion", () => {
  const reason = `ref deletion acme/api ${REF}: It holds a made-up address`;
  const job = (text: string): Job => ({
    id: "j1", lane: "personal", repo: "acme/api", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "building", lease_expires_at: null, attempts: 0, pr_url: null, note: null,
    questions: [], flow: "v3", progress: [], flags: [{ id: "f1", job_id: "j1", kind: "helpmee", reason: text, set_by: "device:d-1", set_at: "2026-12-27T10:00:00Z", cleared_at: null, cleared_by: null }],
  }) as unknown as Job;

  it("links to the card", () => {
    render(<HelpmeePanel jobs={[job(reason)]} />);
    expect(screen.getByRole("link", { name: reason }).getAttribute("href")).toBe("/ops/work-mode/job/j1#ref-deletion");
    cleanup();
    show();
    expect(card().id).toBe("ref-deletion");
  });

  it("filed while the job page is open brings its card", async () => {
    vi.useFakeTimers();
    render(<JobPane initial={jobView(job("pay the invoice"))} isOwner />);
    answer = (_m, path) => (path === "/api/ops/console/jobs/j1" ? Response.json(jobView(job(reason))) : Response.json({}, { status: 404 }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });
});
