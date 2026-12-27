// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Connection, CredentialRequest } from "@ops-hub/client";
import { receiver } from "@ops-hub/client/seal";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionsPane } from "@/components/work-mode/connections-pane";

const URL = "/api/ops/connections/credential";
const ID = "made-up-id.access", SECRET = "made-up-secret-91c2", KEY = "made-up-key-5d1f";
const row = (device: string, over: Partial<Connection> = {}): Connection => ({
  device_id: device, device_name: `pc-${device}`, lane: "personal", name: "planner-access", kind: "device_credential", state: "expired", detail: "planner.example", account: null,
  source: "opsctl", last_error: "needs the website's access token", checked_at: "2026-12-27T10:00:00Z", changed_at: "2026-12-27T09:00:00Z", fix: { text: "Add it here", owner_only: true }, ...over,
});
const keyRow = row("d1", { name: "personal-fake", kind: "mcp_server", detail: "lane key: mcp.example" });

/** The hub and its devices: each device opens what it got with the private key it kept. */
let requests: Map<string, CredentialRequest & { open: (sealed: string) => Promise<string> }>;
let bodies: string[];
let got: Record<string, string>;
let refuse: { error: string; status: number } | null;
let result: { ok: boolean; note: string };
let ready: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  [requests, bodies, got, refuse, result, ready] = [new Map(), [], {}, null, { ok: true, note: "planner-access stored: it works" }, true];
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method !== "POST") {
      const id = new globalThis.URL(u, "https://x.test").searchParams.get("id");
      if (!u.startsWith(URL)) return Response.json([row("d1", { state: "connected", last_error: null })]);
      const r = requests.get(id!)!;
      if (r.state === "waiting" && ready) Object.assign(r, { state: "open" });
      else if (r.state === "checking") Object.assign(r, { state: "done", result });
      return Response.json(r);
    }
    bodies.push(String(init.body));
    const b = JSON.parse(String(init.body)) as { device?: string; name?: string; id?: string; sealed?: string; cancel?: boolean };
    if (refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
    if (b.device) {
      const key = await receiver();
      const id = `c-${b.device}`;
      requests.set(id, { id, device_id: b.device, device_name: `pc-${b.device}`, name: b.name!, state: "waiting", public_key: key.publicKey, created_at: "2026-12-27T10:00:00Z", result: null,
        open: (sealed) => key.open(sealed, { command: id, device: b.device!, name: b.name! }) });
      return Response.json(requests.get(id));
    }
    const r = requests.get(b.id!)!;
    if (b.sealed) got[r.device_id] = await r.open(b.sealed);
    return Response.json(Object.assign(r, b.cancel ? { state: "done", result: { ok: false, note: "cancelled" } } : { state: "checking" }));
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Web Crypto answers on another thread, so time moves in small steps until `check` passes. */
const realTimeout = globalThis.setTimeout;
const until = async (check: () => void) => {
  for (let left = 400; ; left--) {
    try {
      return check();
    } catch (e) {
      if (!left) throw e;
    }
    await settle(50);
    await new Promise((r) => realTimeout(r, 1));
  }
};
const press = async (name: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const START = "Add credential for planner-access on pc-d1";
const open = async (name: string | RegExp = START) => { await press(name); await until(() => expect(document.querySelector("input[type=password]")).toBeTruthy()); };

it("the form comes once the device is ready, only sealed text leaves the browser and the fields are empty at once", async () => {
  ready = false;
  render(<ConnectionsPane initial={[row("d1")]} isOwner />);
  await press(START);
  await settle(3_000);
  expect(screen.getByRole("status").textContent).toContain("Waiting for pc-d1");
  expect(document.querySelector("input[type=password]")).toBeNull();
  ready = true;
  await settle(3_000);
  for (const label of ["Client ID", "Client secret"]) expect([field(label).type, field(label).autocomplete]).toEqual(["password", "off"]);
  expect(screen.getByText(/Zero Trust.*Service Auth.*opsctl-planner/)).toBeTruthy();
  type("Client ID", ` ${ID} `);
  type("Client secret", SECRET);
  fireEvent.click(screen.getByRole("button", { name: "Encrypt and send" }));
  await settle();
  for (const i of document.querySelectorAll("input")) expect(i.value).not.toContain("made-up");
  await until(() => expect(screen.getByRole("status").textContent).toContain("it works"));
  expect(JSON.parse(got.d1)).toEqual({ client_id: ID, client_secret: SECRET });
  expect(bodies.map((b) => Object.keys(JSON.parse(b)))).toEqual([["device", "name"], ["id", "sealed"]]);
  expect(bodies.join() + document.body.innerHTML).not.toMatch(/made-up/);
  expect(screen.getByRole("listitem").textContent).toContain("connected");
  const n = vi.mocked(fetch).mock.calls.length;
  await settle(20_000);
  expect(vi.mocked(fetch).mock.calls.length).toBe(n);
});

it("a refused value shows the device's reason and can be sent again", async () => {
  result = { ok: false, note: "the website refused the token; nothing stored" };
  render(<ConnectionsPane initial={[row("d1", { state: "connected" })]} isOwner />);
  await open("Replace credential for planner-access on pc-d1");
  type("Client ID", ID);
  type("Client secret", SECRET);
  await press("Encrypt and send");
  await until(() => expect(screen.getByRole("alert").textContent).toContain("the website refused the token"));
  expect(screen.getByRole("button", { name: /^(Add|Replace) credential for/ })).toBeTruthy();
});

it("the other devices with the row get their own sealed text", async () => {
  render(<ConnectionsPane initial={[row("d1"), row("d2", { lane: "work" }), row("d3")]} isOwner />);
  await open();
  const also = within(screen.getByRole("group", { name: "Also store on" })).getAllByRole("checkbox") as HTMLInputElement[];
  expect(also.map((c) => c.closest("label")!.textContent)).toEqual(["pc-d2", "pc-d3"]);
  fireEvent.click(also[0]);
  type("Client ID", ID);
  type("Client secret", SECRET);
  await press("Encrypt and send");
  await until(() => expect(screen.getAllByRole("status").filter((s) => s.textContent!.includes("it works"))).toHaveLength(2));
  expect(Object.keys(got).sort()).toEqual(["d1", "d2"]);
  expect(got.d2).toBe(got.d1);
  expect(new Set(bodies.filter((b) => b.includes("sealed"))).size).toBe(2);
});

it("a lane server's key is one field and goes as it is", async () => {
  render(<ConnectionsPane initial={[keyRow]} isOwner />);
  await open("Add credential for personal-fake on pc-d1");
  expect(document.querySelectorAll("input[type=password]")).toHaveLength(1);
  type("Key", KEY);
  await press("Encrypt and send");
  await until(() => expect(got.d1).toBe(KEY));
});

it("a busy device, an old hub and a cancel are said", async () => {
  render(<ConnectionsPane initial={[row("d1")]} isOwner />);
  refuse = { error: "busy", status: 409 };
  await press(START);
  expect(screen.getByRole("alert").textContent).toContain("another command");
  refuse = { error: "not_found", status: 404 };
  await press(START);
  expect(screen.getByRole("alert").textContent).toContain("Not available yet");
  refuse = null;
  await open();
  await press("Cancel");
  expect(JSON.parse(bodies.at(-1)!)).toEqual({ id: "c-d1", cancel: true });
  expect(document.querySelector("input[type=password]")).toBeNull();
});

it("only the owner sees the button, and only on rows that take a value", () => {
  const { unmount } = render(<ConnectionsPane initial={[row("d1")]} isOwner={false} />);
  expect(screen.queryByRole("button", { name: /credential for/ })).toBeNull();
  unmount();
  render(<ConnectionsPane initial={[row("d1", { name: "github:me", kind: "github" }), row("d1", { name: "personal-x", kind: "mcp_server", detail: "lane login: x" })]} isOwner />);
  expect(screen.queryByRole("button", { name: /credential for/ })).toBeNull();
});

it("a link to one row scrolls to it", () => {
  render(<ConnectionsPane initial={[row("d1"), row("d2")]} isOwner focus={{ device: "d2", name: "planner-access" }} />);
  const [seen] = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as HTMLElement[];
  expect([seen.dataset.device, seen.dataset.name]).toEqual(["d2", "planner-access"]);
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.calls).toHaveLength(1);
});
