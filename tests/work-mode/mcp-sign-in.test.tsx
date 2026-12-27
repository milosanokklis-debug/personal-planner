// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ClaudeLogin, Connection } from "@ops-hub/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionsPane } from "@/components/work-mode/connections-pane";

const URL = "/api/ops/connections/claude-login";
const LINK = "https://auth.fake.example/authorize?state=s";
const BACK = "http://localhost:3118/callback?code=abc&state=s";
const row = (over: Partial<Connection> = {}): Connection => ({
  device_id: "d-3", device_name: "zeepo-hub", lane: "hub", name: "hub-fake", kind: "mcp_server", state: "expired", detail: "lane login: mcp.fake.example", account: null,
  source: "opsctl", last_error: "needs authentication", checked_at: "2026-12-27T10:00:00Z", changed_at: "2026-12-27T09:00:00Z",
  fix: { text: "Sign in to hub-fake from the site's Connections page.", owner_only: true }, ...over,
});
const FAKE = row();
const PERSONAL = row({ device_id: "d-1", device_name: "zeepo", lane: "personal", name: "github:me", kind: "github", state: "connected", detail: "me", last_error: null,
  fix: { text: "On zeepo, run `gh auth login`.", owner_only: true } });
const login = (over: Partial<ClaudeLogin> = {}): ClaudeLogin =>
  ({ id: "l1", device_id: "d-3", device_name: "zeepo-hub", connection: "hub-fake", state: "waiting", url: null, created_at: "2026-12-27T10:00:00Z", result: null, ...over });
const SIGN_IN = "Sign in to hub-fake on zeepo-hub";

let polled: ClaudeLogin;
let refuse: { error: string; status: number } | null;
let posts: unknown[];
beforeEach(() => {
  vi.useFakeTimers();
  [polled, refuse, posts] = [login(), null, []];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(u.startsWith(URL) ? polled : [{ ...FAKE, state: "connected", last_error: null }, PERSONAL]);
    const b = JSON.parse(String(init.body)) as { code?: string };
    posts.push(b);
    if (refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
    return Response.json(login(b.code ? { state: "checking" } : {}));
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };
const open = async () => {
  await press(SIGN_IN);
  polled = login({ state: "open", url: LINK });
  await settle(3_000);
};
const paste = (value: string) => fireEvent.change(screen.getByLabelText("Address after signing in to hub-fake on zeepo-hub"), { target: { value } });

it("a server that needs a login shows under its lane only, as needs login with its fix step", () => {
  render(<ConnectionsPane initial={[FAKE, PERSONAL]} isOwner />);
  const hub = within(screen.getByRole("region", { name: "hub" })).getByRole("listitem");
  expect(hub.textContent).toContain("hub-fake");
  expect(within(hub).getByText("needs login")).toBeTruthy();
  expect(within(hub).queryByText("expired")).toBeNull();
  expect(hub.textContent).toContain("Sign in to hub-fake from the site's Connections page.");
  expect(within(hub).getByRole("button", { name: SIGN_IN })).toBeTruthy();
  expect(screen.getByRole("region", { name: "personal" }).textContent).not.toContain("hub-fake");
});

it("the link with its site, the pasted address, then the row reads connected", async () => {
  render(<ConnectionsPane initial={[FAKE, PERSONAL]} isOwner />);
  await open();
  const a = screen.getByRole("link", { name: "Open the sign-in page at auth.fake.example" });
  expect([a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]).toEqual([LINK, "_blank", "noreferrer"]);
  const status = screen.getByRole("status").textContent;
  expect(status).toContain("may show a page that does not load");
  expect(status).toContain("copy its whole address");
  paste(` ${BACK} `);
  await press("Finish sign-in");
  expect(posts).toEqual([{ device: "d-3", connection: "hub-fake" }, { id: "l1", code: BACK }]);
  polled = login({ state: "done", result: { ok: true, note: "signed in to hub-fake" } });
  await settle(3_000);
  const hub = within(screen.getByRole("region", { name: "hub" })).getByRole("listitem");
  expect(within(hub).getByText("connected")).toBeTruthy();
  expect(within(hub).queryByRole("button", { name: SIGN_IN })).toBeNull();
});

it("a wrong address is refused in words that fit an address, and can be pasted again", async () => {
  render(<ConnectionsPane initial={[FAKE]} isOwner />);
  await open();
  refuse = { error: "bad_body", status: 422 };
  paste("abc");
  await press("Finish sign-in");
  expect(screen.getByRole("alert").textContent).toContain("whole address");
  expect(screen.getByRole("button", { name: "Finish sign-in" })).toBeTruthy();
});

it("a person who is not the owner sees no button", () => {
  render(<ConnectionsPane initial={[FAKE]} isOwner={false} />);
  expect(screen.getByText("needs login")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("no sign-in for a key server, a connected one or a server no lane attached; only a lane's server reads needs login", () => {
  render(<ConnectionsPane isOwner initial={[
    row({ name: "hub-key", detail: "lane key: mcp.key.example", fix: { text: "On zeepo-hub, run `opsctl connections key hub-key` and paste the key.", owner_only: true } }),
    row({ name: "hub-done", state: "connected" }),
    row({ name: "linear", detail: null }),
  ]} />);
  expect(screen.queryByRole("button", { name: /^Sign in/ })).toBeNull();
  const [key, , linear] = screen.getAllByRole("listitem");
  expect(key.textContent).toContain("opsctl connections key hub-key");
  expect(within(linear).getByText("expired")).toBeTruthy();
});
