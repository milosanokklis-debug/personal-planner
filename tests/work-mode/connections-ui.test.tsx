// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Connection } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { ConnectionsPane } from "@/components/work-mode/connections-pane";
import { WorkShell } from "@/components/work-mode/shell";

const row = (over: Partial<Connection>): Connection => ({
  device_id: "d-1", device_name: "zeepo", lane: "personal", name: "claude.ai Figma", kind: "claude_ai_connector", state: "expired",
  detail: null, account: null, source: "opsctl", last_error: "needs authentication", checked_at: "2026-12-16T10:00:00Z", changed_at: "2026-12-16T09:00:00Z",
  fix: { text: "On zeepo, open claude.ai connectors and reconnect Figma", owner_only: true, url: "https://claude.ai/settings/connectors" },
  ...over,
});
const FIGMA = row({});
const GH = row({ device_id: "d-2", device_name: "work-pc", lane: "work", name: "github:milo", kind: "github", state: "connected", last_error: null,
  fix: { text: "On work-pc, run `gh auth login -h github.com` and sign in as milo", owner_only: true } });

let reqs: { url: string; method: string; body: unknown }[] = [];
beforeEach(() => {
  reqs = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    reqs.push({ url: u, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u === "/api/ops/connections") return Response.json([FIGMA, GH]);
    if (u === "/api/ops/connections/test") return Response.json({ queued: ["zeepo"], skipped: [] });
    return Response.json({ ok: true, queued: true });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Connections pane", () => {
  it("groups rows by lane then device; an expired claude.ai Figma row shows expired and the connectors link", () => {
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    const personal = screen.getByRole("region", { name: "personal" });
    expect(within(personal).getByRole("heading", { name: "zeepo" })).toBeTruthy();
    const figma = within(personal).getByRole("listitem");
    expect(figma.textContent).toContain("claude.ai Figma");
    expect(figma.textContent).toContain("expired");
    expect(figma.textContent).toContain("needs authentication");
    expect(within(figma).getByRole("link", { name: /reconnect Figma/ }).getAttribute("href")).toBe("https://claude.ai/settings/connectors");
    expect(within(figma).getByText(/checked/i)).toBeTruthy();
    const work = screen.getByRole("region", { name: "work" });
    expect(within(work).getByRole("listitem").textContent).toContain("gh auth login");
    expect(within(work).queryByRole("link")).toBeNull();
  });

  it("Re-test POSTs the row's {lane, device}", async () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test claude.ai Figma on zeepo" }));
    await waitFor(() => expect(reqs.some((r) => r.url === "/api/ops/connections/test")).toBe(true));
    expect(reqs.find((r) => r.url === "/api/ops/connections/test")).toEqual({ url: "/api/ops/connections/test", method: "POST", body: { lane: "personal", device: "d-1" } });
    expect((await screen.findByRole("status")).textContent).toContain("zeepo");
  });

  it("Ask me POSTs the row's helpmee", async () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Ask me about claude.ai Figma on zeepo" }));
    await waitFor(() => expect(reqs).toContainEqual({ url: "/api/ops/connections/helpmee", method: "POST", body: { device: "d-1", name: "claude.ai Figma" } }));
  });

  it("Re-test all POSTs once per lane shown", async () => {
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test all" }));
    await waitFor(() => expect(reqs.filter((r) => r.url === "/api/ops/connections/test").map((r) => r.body)).toEqual([{ lane: "personal" }, { lane: "work" }]));
  });

  it("two devices that share a name stay apart", () => {
    render(<ConnectionsPane initial={[FIGMA, row({ device_id: "d-9" })]} isOwner />);
    expect(within(screen.getByRole("region", { name: "personal" })).getAllByRole("heading", { name: "zeepo" })).toHaveLength(2);
  });

  it("Re-test all goes on to the next lane after a refusal and shows both", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      reqs.push({ url: u, method: init?.method ?? "GET", body });
      if (body?.lane === "personal") return Response.json({ error: "unavailable" }, { status: 503 });
      return Response.json({ queued: ["work-pc"], skipped: [] });
    }));
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test all" }));
    expect((await screen.findByRole("alert")).textContent).toContain("work-pc");
    expect(reqs.filter((r) => r.url === "/api/ops/connections/test")).toHaveLength(2);
  });

  it("a non-owner gets no buttons", () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("refreshes every 60 s while the tab is visible, not while it is hidden", async () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    await act(async () => { await vi.advanceTimersByTimeAsync(59_000); });
    expect(reqs).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(reqs).toEqual([{ url: "/api/ops/connections", method: "GET", body: undefined }]);
    expect(screen.getByRole("region", { name: "work" })).toBeTruthy();
    hidden = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(reqs).toHaveLength(1);
  });
});

describe("Connections per account and personal agents", () => {
  const A = { device_id: "d-1", device_name: "zeepo", lane: "personal" as const, state: "connected" as const, last_error: null };
  const ROWS: Connection[] = [
    row({ ...A, name: "claude-login", kind: "claude_login", account: "a@x", fix: { text: "On zeepo, run `claude auth login` as the agent user and finish the browser login as a@x.", owner_only: true } }),
    row({ ...A, name: "claude.ai Figma", kind: "claude_ai_connector", account: "a@x" }),
    row({ ...A, name: "github:l1", kind: "github", account: "l1", fix: { text: "On zeepo, run `gh auth login -h github.com` and sign in as l1.", owner_only: true } }),
    row({ ...A, name: "canvas:uni", kind: "personal_agent", source: "ops-pc", account: "uni", state: "expired", last_error: "not signed in",
      fix: { text: "On zeepo, as the lane user, run `ops-pc canvas login uni` and sign in to Canvas in the window that opens.", owner_only: true } }),
    row({ ...A, name: "email:home", kind: "personal_agent", source: "ops-pc", account: "h@z",
      fix: { text: "On zeepo, run `ops-pc email login home` and sign in as h@z.", owner_only: true } }),
    row({ ...A, name: "plugin:x", kind: "mcp_server", account: null, fix: { text: "On zeepo, start `claude`, run /mcp, pick plugin:x and choose Authenticate.", owner_only: true } }),
  ];
  const names = (account: string) => within(screen.getByRole("group", { name: account })).getAllByRole("listitem").map((li) => li.getAttribute("data-name"));

  it("puts each row in the section of its own account under its device", () => {
    render(<ConnectionsPane initial={ROWS} isOwner />);
    const personal = screen.getByRole("region", { name: "personal" });
    expect(within(personal).getByRole("heading", { name: "zeepo" })).toBeTruthy();
    expect(names("a@x")).toEqual(["claude-login", "claude.ai Figma"]);
    expect(names("l1")).toEqual(["github:l1"]);
    expect(names("uni")).toEqual(["canvas:uni"]);
    expect(names("h@z")).toEqual(["email:home"]);
    expect(names("account unknown")).toEqual(["plugin:x"]);
  });

  it("a personal agent shows its kind, state, fix command and Ask me, and no Re-test", async () => {
    render(<ConnectionsPane initial={ROWS} isOwner />);
    const uni = within(screen.getByRole("group", { name: "uni" })).getByRole("listitem");
    expect(uni.textContent).toContain("Personal agent: Canvas");
    expect(uni.textContent).toContain("expired");
    expect(uni.textContent).toContain("ops-pc canvas login uni");
    expect(within(uni).queryByRole("button", { name: /Re-test/ })).toBeNull();
    expect(within(screen.getByRole("group", { name: "h@z" })).getByRole("listitem").textContent).toContain("Personal agent: email");
    fireEvent.click(within(uni).getByRole("button", { name: "Ask me about canvas:uni on zeepo" }));
    await waitFor(() => expect(reqs).toContainEqual({ url: "/api/ops/connections/helpmee", method: "POST", body: { device: "d-1", name: "canvas:uni" } }));
    expect(within(screen.getByRole("group", { name: "a@x" })).getAllByRole("button", { name: /Re-test/ })).toHaveLength(2);
  });
});

describe("Canvas sign-in from the pane (hub v3.75)", () => {
  const FIX = "On zeepo, as the lane user, run `ops-pc canvas login uni` and sign in to Canvas in the window that opens.";
  const UNI = row({ name: "canvas:uni", kind: "personal_agent", source: "ops-pc", account: "uni", state: "expired", last_error: "not signed in", fix: { text: FIX, owner_only: true } });
  const req = (state: string, result: unknown = null) => ({ id: "r1", device_id: "d-1", agent: "canvas", action: "login", label: "uni", state, result });
  let states: unknown[] = [];
  let postStatus = 200;
  beforeEach(() => {
    states = [];
    postStatus = 200;
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      reqs.push({ url: u, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (u === "/api/ops/connections") return Response.json([{ ...UNI, state: "connected", last_error: null }]);
      if (u === "/api/ops/connections/canvas-login") return postStatus === 200 ? Response.json(req("pending")) : Response.json({ error: postStatus === 404 ? "not_found" : "busy" }, { status: postStatus });
      if (u.startsWith("/api/ops/connections/canvas-login?id=")) {
        const next = states.shift();
        return typeof next === "number" ? Response.json({ error: "owner_only" }, { status: next }) : Response.json(next);
      }
      return Response.json({ ok: true, queued: true });
    }));
  });
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  const uniRow = () => within(screen.getByRole("group", { name: "uni" })).getByRole("listitem");

  it("Sign in to Canvas shows waiting, window open, then the failure with the manual step", async () => {
    vi.useFakeTimers();
    states = [req("claimed"), req("done", { ok: false, note: "no display on this PC: run ops-pc canvas login uni there by hand" })];
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" })); });
    expect(reqs).toContainEqual({ url: "/api/ops/connections/canvas-login", method: "POST", body: { device: "d-1", label: "uni" } });
    expect(uniRow().textContent).toContain("Waiting for zeepo to pick it up");
    await tick();
    expect(uniRow().textContent).toContain("A Chrome window is open on zeepo: sign in there");
    await tick();
    expect(uniRow().textContent).toContain("Failed: no display on this PC");
    expect(within(uniRow()).getByRole("alert").textContent).toContain("ops-pc canvas login uni");
    await tick();
    expect(reqs.filter((r) => r.url.includes("?id="))).toHaveLength(2);
  });

  it("a sign-in that ends ok shows Signed in and reloads the connections", async () => {
    vi.useFakeTimers();
    states = [req("done", { ok: true, note: "signed in" })];
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" })); });
    await tick();
    expect(uniRow().textContent).toContain("Signed in");
    expect(uniRow().textContent).toContain("connected");
    expect(reqs.filter((r) => r.url === "/api/ops/connections")).toHaveLength(1);
  });

  it("polling waits while the tab is hidden", async () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    states = [req("claimed")];
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" })); });
    hidden = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(reqs.filter((r) => r.url.includes("?id="))).toHaveLength(0);
    hidden = false;
    await tick();
    expect(reqs.filter((r) => r.url.includes("?id="))).toHaveLength(1);
  });

  it("a refused poll stops polling and shows the failure with the manual step", async () => {
    vi.useFakeTimers();
    states = [403];
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" })); });
    await tick();
    expect(within(uniRow()).getByRole("alert").textContent).toContain("ops-pc canvas login uni");
    await tick();
    await tick();
    expect(reqs.filter((r) => r.url.includes("?id="))).toHaveLength(1);
  });

  it("a second Add press for a label already signing in starts no second request", async () => {
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    const input = screen.getByRole("textbox", { name: "New Canvas account label on zeepo" });
    for (let i = 0; i < 2; i++) {
      fireEvent.change(input, { target: { value: "school2" } });
      fireEvent.click(screen.getByRole("button", { name: "Add Canvas account on zeepo" }));
      await screen.findByText(/Waiting for zeepo to pick it up/);
    }
    expect(reqs.filter((r) => r.url === "/api/ops/connections/canvas-login")).toHaveLength(1);
  });

  it("an old hub's 404 shows Not available yet with the manual step; a busy 409 names the device", async () => {
    postStatus = 404;
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" }));
    await waitFor(() => expect(uniRow().textContent).toContain(`Not available yet: ${FIX}`));
    postStatus = 409;
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Canvas as uni on zeepo" }));
    await waitFor(() => expect(uniRow().textContent).toContain("Another Canvas action is running on zeepo"));
  });

  it("Add Canvas account checks the label inline, then asks the device to sign in the new label", async () => {
    render(<ConnectionsPane initial={[UNI]} isOwner />);
    const input = screen.getByRole("textbox", { name: "New Canvas account label on zeepo" });
    fireEvent.change(input, { target: { value: "bad label!" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Canvas account on zeepo" }));
    expect(screen.getByText(/letters, digits, - and _/)).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(reqs).toHaveLength(0);
    fireEvent.change(input, { target: { value: "school2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Canvas account on zeepo" }));
    await waitFor(() => expect(reqs).toContainEqual({ url: "/api/ops/connections/canvas-login", method: "POST", body: { device: "d-1", label: "school2" } }));
    expect(await screen.findByText(/Waiting for zeepo to pick it up/)).toBeTruthy();
  });

  it("a non-owner sees no sign-in button and no add form; a non-Canvas row gets no sign-in button", () => {
    render(<ConnectionsPane initial={[UNI, FIGMA]} isOwner={false} />);
    expect(screen.queryByRole("button", { name: /Sign in to Canvas/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    expect(screen.queryByRole("button", { name: /Sign in to Canvas|Add Canvas account/ })).toBeNull();
  });
});

describe("Connections rail link", () => {
  it("shows in every lane beside Agents (and Hub repos on the hub lane)", () => {
    for (const lane of ["personal", "work", "hub"] as const) {
      const board: LaneBoard = { lane, repos: [], projects: [] };
      render(<WorkShell lane={lane} board={board} activeView="connections"><p>page</p></WorkShell>);
      const link = screen.getAllByRole("link", { name: "Connections" })[0];
      expect(link.getAttribute("href")).toBe(`/ops/work-mode/connections?lane=${lane}`);
      expect(link.getAttribute("aria-current")).toBe("page");
      expect(screen.getAllByRole("link", { name: "Agents" }).length).toBeGreaterThan(0);
      if (lane === "hub") expect(screen.getAllByRole("link", { name: "Hub repos" }).length).toBeGreaterThan(0);
      cleanup();
    }
  });
});
