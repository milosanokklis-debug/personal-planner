// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";
import { JobPane } from "@/components/work-mode/job-pane";
import { jobView } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "work", repo: "acme/api", path: ".", title: "Rate limits", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], priority: 2, ...over,
}) as Job;

let posts: { url: string; body: unknown; answer: (r: Response) => void }[];
let polled: (r: Response) => void;
const JOB_READ = "/api/ops/console/jobs/j1";
const show = (over: Record<string, unknown> = {}) => render(<JobPane initial={jobView(job(over))} />);
const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Priority" });
const change = (to: string) => fireEvent.change(select(), { target: { value: to } });
const answer = (i: number, r: Response) => act(async () => posts[i].answer(r));

beforeEach(() => {
  posts = [];
  nav.refresh.mockClear();
  vi.useFakeTimers({ now: Date.parse("2026-12-28T12:00:00.000Z") });
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => new Promise<Response>((ok) => {
    if (init.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)), answer: ok });
    else if (url === JOB_READ) polled = ok;
  })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the job page's priority", () => {
  it("is posted, shown at once and kept, without losing the focus", async () => {
    show();
    expect([...select().options].map((o) => o.text)).toEqual(["P0", "P1", "P2", "P3"]);
    expect(select().value).toBe("2");
    select().focus();
    change("0");
    expect([select().value, select().disabled]).toEqual(["0", false]);
    expect(posts.map((p) => [p.url, p.body])).toEqual([["/api/ops/jobs/j1/priority", { priority: 0 }]]);
    await answer(0, Response.json({ id: "j1", priority: 0 }));
    expect(select().value).toBe("0");
    expect(document.activeElement).toBe(select());
    expect(nav.refresh).toHaveBeenCalledTimes(1); // the browser's Back then shows the new one
  });

  it("goes back to the old value and says why when the hub refuses", async () => {
    show();
    change("0");
    await answer(0, Response.json({ error: "bad_state" }, { status: 409 }));
    expect(select().value).toBe("2");
    expect(screen.getByRole("alert").textContent).toBe("Rate limits changed in the meantime, so it stays P2.");
    change("1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("quick changes are sent in turn, and the last one wins", async () => {
    show();
    change("1");
    change("0");
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }]);
    await answer(0, Response.json({}));
    expect(posts.map((p) => p.body)).toEqual([{ priority: 1 }, { priority: 0 }]);
    await answer(1, Response.json({ error: "hub_unavailable" }, { status: 503 }));
    expect(select().value).toBe("1");
    expect(screen.getByRole("alert").textContent).toBe("The hub is unavailable. Rate limits stays P1.");
  });

  it("a read that started before a change does not bring the old value back, a later one brings the hub's", async () => {
    show();
    await act(async () => vi.advanceTimersByTime(10_000));
    change("0");
    await answer(0, Response.json({}));
    await act(async () => polled(Response.json(jobView(job()))));
    expect(select().value).toBe("0");
    await act(async () => vi.advanceTimersByTime(10_000));
    await act(async () => polled(Response.json(jobView(job({ priority: 3 })))));
    expect(select().value).toBe("3");
  });

  it.each([["a closed job", { state: "done" }], ["an older hub", { priority: undefined }]])("%s has no select", (_, over) => {
    show(over);
    expect(screen.queryByRole("combobox", { name: "Priority" })).toBeNull();
  });
});

describe("the job page's PRs", () => {
  const prs = () => screen.getAllByRole("link", { name: /^PR/ }).map((a) => [a.textContent!.trim(), a.getAttribute("href")]);

  it("links every PR, with the repo when there are more", () => {
    show({ pr_url: "https://github.com/acme/api/pull/41", pr_urls: ["https://github.com/acme/api/pull/41", "https://github.com/acme/web/pull/42"] });
    expect(prs()).toEqual([["PR api 41 (opens in a new tab)", "https://github.com/acme/api/pull/41"], ["PR web 42 (opens in a new tab)", "https://github.com/acme/web/pull/42"]]);
  });

  it("one PR needs only its number", () => {
    show({ pr_url: "https://github.com/acme/api/pull/41" });
    expect(prs()).toEqual([["PR 41 (opens in a new tab)", "https://github.com/acme/api/pull/41"]]);
  });
});
