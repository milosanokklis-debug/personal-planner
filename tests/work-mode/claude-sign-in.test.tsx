// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ClaudeLogin, Connection } from "@ops-hub/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionsPane } from "@/components/work-mode/connections-pane";

const URL = "/api/ops/connections/claude-login";
const LINK = "https://claude.ai/oauth/authorize?state=s";
const ROW: Connection = {
  device_id: "d-1", device_name: "zeepo", lane: "personal", name: "claude-login", kind: "claude_login", state: "expired", detail: null, account: null,
  source: "opsctl", last_error: "not logged in", checked_at: "2026-12-26T10:00:00Z", changed_at: "2026-12-26T09:00:00Z", fix: { text: "Sign in", owner_only: true },
};
const login = (over: Partial<ClaudeLogin> = {}): ClaudeLogin => ({ id: "l1", device_id: "d-1", device_name: "zeepo", connection: null, state: "waiting", url: null, created_at: "2026-12-26T10:00:00Z", result: null, ...over });

let polled: ClaudeLogin;
let refuse: string | null;
let posts: unknown[];
let gets: string[];
beforeEach(() => {
  vi.useFakeTimers();
  [polled, refuse, posts, gets] = [login(), null, [], []];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method !== "POST") {
      gets.push(u);
      return Response.json(u.startsWith(URL) ? polled : [{ ...ROW, state: "connected" }]);
    }
    const b = JSON.parse(String(init.body)) as { code?: string; cancel?: boolean };
    posts.push(b);
    if (refuse) return Response.json({ error: refuse }, { status: 409 });
    return Response.json(b.code ? login({ state: "checking" }) : b.cancel ? login({ state: "done", result: { ok: false, note: "cancelled" } }) : login());
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };

it("start, open the link, paste the code, signed in; the row shows its new state and polling stops", async () => {
  render(<ConnectionsPane initial={[ROW]} isOwner />);
  await press("Sign in to Claude on zeepo");
  expect(screen.getByRole("status").textContent).toContain("Waiting for zeepo");
  polled = login({ state: "open", url: LINK });
  await settle(3_000);
  const a = screen.getByRole("link", { name: "Open the Claude sign-in page" });
  expect([a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]).toEqual([LINK, "_blank", "noreferrer"]);
  fireEvent.change(screen.getByLabelText("Claude sign-in code for zeepo"), { target: { value: " abc#def " } });
  await press("Finish sign-in");
  expect(posts).toEqual([{ device: "d-1" }, { id: "l1", code: "abc#def" }]);
  polled = login({ state: "done", result: { ok: true, note: "signed in as me@x" } });
  await settle(3_000);
  expect(screen.getByRole("status").textContent).toContain("signed in as me@x");
  expect(screen.getByRole("listitem").textContent).toContain("connected");
  const n = gets.filter((u) => u.startsWith(URL)).length;
  await settle(10_000);
  expect(gets.filter((u) => u.startsWith(URL))).toHaveLength(n);
});

it("a failure and a busy device are said, and it can start again; a cancel ends it", async () => {
  render(<ConnectionsPane initial={[ROW]} isOwner />);
  refuse = "busy";
  await press("Sign in to Claude on zeepo");
  expect(screen.getByRole("alert").textContent).toContain("another command");
  refuse = null;
  await press("Sign in to Claude on zeepo");
  await press("Cancel sign-in");
  expect(posts.at(-1)).toEqual({ id: "l1", cancel: true });
  expect(screen.getByRole("alert").textContent).toContain("cancelled");
  expect(screen.getByRole("button", { name: "Sign in to Claude on zeepo" })).toBeTruthy();
});

it("only the owner sees the button, and only on a Claude login", () => {
  const { unmount } = render(<ConnectionsPane initial={[ROW]} isOwner={false} />);
  expect(screen.queryByRole("button", { name: /Sign in to Claude/ })).toBeNull();
  unmount();
  render(<ConnectionsPane initial={[{ ...ROW, name: "github:me", kind: "github" }]} isOwner />);
  expect(screen.queryByRole("button", { name: /Sign in to Claude/ })).toBeNull();
});
