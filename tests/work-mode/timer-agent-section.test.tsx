// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PcAgent, PcAgentVersion } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/agents/timers", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { TimerAgentSection } from "@/components/work-mode/timer-agent-section";

const EMAIL = {
  senders_include: ["prof@school.edu"], senders_exclude: [], labels: [], subject_keywords: [], keywords: [],
  importance_rule: "Important: anything from a professor.", lookback_days: 7, max_threads: 500, reply_window_days: 30, context_notes: "", context_links: [],
};
const V1: PcAgentVersion = {
  device_id: "d-1", agent: "email", version: 1, settings: { ...EMAIL, senders_include: [] }, schedule: { days: [], times: ["06:00", "12:00"] }, paused: false,
  changed_by: "device:d-1", changed_at: "2026-12-01T00:00:00.000Z", note: "defaults",
};
const V2: PcAgentVersion = { ...V1, version: 2, settings: EMAIL, changed_by: "person:owner@x.test", changed_at: "2026-12-18T10:00:00.000Z", note: null };
const ROW: PcAgent = {
  ...V2, device_name: "my-pc",
  status: { applied_version: 2, next_run_at: "2026-12-19T11:00:00.000Z", timer_state: "active", reported_at: "2026-12-18T10:01:00.000Z" },
  feed_health: { last_success_at: "2026-12-18T11:00:00.000Z", last_error_at: null, last_error: null }, run_request: null,
  last_run: { started_at: "2026-12-18T11:00:00.000Z", ended_at: "2026-12-18T11:00:40.000Z", outcome: "done" },
};

let reqs: { url: string; method: string; body: unknown }[] = [];
let reply: (url: string, method: string) => Response;
beforeEach(() => {
  reqs = [];
  reply = (url, method) => {
    if (url.includes("/history") || method === "GET") return Response.json({ versions: [V2, V1] });
    if (method === "PUT") return Response.json({ ...V2, version: 3 });
    return Response.json({ id: "rq-1", device_id: "d-1", agent: "email", state: "pending", created_by: "person:owner@x.test", created_at: "2026-12-18T10:00:00.000Z", claimed_at: null, finished_at: null, result: null });
  };
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    reqs.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return reply(u, method);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const writes = () => reqs.filter((r) => r.method !== "GET");

describe("Timer agent section", () => {
  it("shows the device, schedule, next and last run, state, and sends logins to the Connections tab", () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    const s = screen.getByRole("region", { name: /email/ });
    expect(s.textContent).toContain("my-pc");
    expect(within(s).getByText(/next run/i)).toBeTruthy();
    expect(within(s).getByText(/last run/i)).toBeTruthy();
    expect(within(s).getByLabelText("Time 1")).toHaveProperty("value", "06:00");
    expect(within(s).getByLabelText("Time 2")).toHaveProperty("value", "12:00");
    expect(within(s).getByRole("link", { name: /Connections/ }).getAttribute("href")).toContain("/ops/work-mode/connections");
    expect(s.querySelector('input[type="password"]')).toBeNull();
  });

  it("Last run is the latest qol run of that agent, with its outcome; feed health only when there is none", () => {
    const lastRun = () => screen.getByText("Last run").nextElementSibling?.textContent;
    const { rerender } = render(<TimerAgentSection device="d-1" agent="email" row={{ ...ROW, last_run: { started_at: "2026-12-18T15:30:00.000Z", ended_at: null, outcome: "error" } }} />);
    expect(lastRun()).toMatch(/Dec 18.*error/);
    rerender(<TimerAgentSection device="d-1" agent="email" row={{ ...ROW, last_run: null }} />);
    expect(lastRun()).not.toMatch(/error|done/);
    expect(lastRun()).toMatch(/Dec 18/);
  });

  it("a bad sender shows the field error on Save and sends no request", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByLabelText("Senders to watch"), { target: { value: "prof@school.edu\nbad sender" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Senders to watch/);
    expect(writes()).toEqual([]);
  });

  it("a secret-looking value is refused before it is sent", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: "ghp_abcdefghijklmnopqrstuvwxyz0123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Keywords/);
    expect(writes()).toEqual([]);
  });

  it.each(["1//0gLk3Rx-9aB_cD2eF-gH7iJ_kL8mN-oP9qR", "GOCSPX-Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9", "q7Zk2+Lm9/Xw4Rt8Yp1Nv/6Hs3Jd0Fb5Gc/Ke7Wu2Ma=="])("the hub's wider secret shape %s is refused before it is sent", async (v) => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: v } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Keywords/);
    expect(writes()).toEqual([]);
  });

  it("a link carrying a credential run is refused before it is sent", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Context links" }), { target: { value: "https://school.instructure.com/feeds/calendars/user_Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3.ics" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Context links/);
    expect(writes()).toEqual([]);
  });

  it("a plain link and a note with a dated link are saved", async () => {
    const doc = "https://www.vsac.org/scholarships/apply?year=2026";
    const note = "See https://example.org/scholarships/2026-undergrad-awards-list";
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Context links" }), { target: { value: doc } });
    fireEvent.change(screen.getByRole("textbox", { name: "Context notes" }), { target: { value: note } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toMatchObject({ settings: { context_links: [doc], context_notes: note } });
  });

  it("a schedule edit saves the whole version on base_version 2", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.click(screen.getByRole("button", { name: "Mon" }));
    fireEvent.change(screen.getByLabelText("Time 1"), { target: { value: "07:15" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove time 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual({
      url: "/api/ops/timer-agents/d-1/email", method: "PUT",
      body: { settings: EMAIL, schedule: { days: ["mon"], times: ["07:15"] }, paused: false, base_version: 2 },
    });
  });

  it("a hub 422 marks the field it names", async () => {
    reply = () => Response.json({ error: "invalid", field: "settings.keywords[0]", detail: "settings.keywords[0] looks like a credential" }, { status: 422 });
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: "exam" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Keywords/);
    expect(screen.getByLabelText("Keywords").getAttribute("aria-invalid")).toBe("true");
  });

  it("Pause saves the same version with paused true", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({ settings: EMAIL, schedule: V2.schedule, paused: true, base_version: 2 });
  });

  it("Pause keeps the unsaved edits in the form", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: "exam" } });
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect((await screen.findByRole("status")).textContent).toContain("v3");
    expect(screen.getByLabelText("Keywords")).toHaveProperty("value", "exam");
  });

  it("picking v1 in history and confirming Revert sends version 1 on base_version 2", async () => {
    render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.click(screen.getByRole("button", { name: /History/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Revert to v1" }));
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm revert to v1" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual({ url: "/api/ops/timer-agents/d-1/email", method: "POST", body: { action: "revert", version: 1, base_version: 2 } });
    expect(screen.getByText(/device:d-1/)).toBeTruthy();
  });

  it("Run now sends one request and stays disabled while it is pending", async () => {
    const { rerender } = render(<TimerAgentSection device="d-1" agent="email" row={ROW} />);
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(writes()).toEqual([{ url: "/api/ops/timer-agents/d-1/email", method: "POST", body: { action: "run" } }]));
    await waitFor(() => expect(screen.getByRole("button", { name: /Run now|Run requested/ }).hasAttribute("disabled")).toBe(true));
    rerender(<TimerAgentSection device="d-1" agent="email" row={{ ...ROW, run_request: { id: "rq-1", state: "claimed", created_by: "person:owner@x.test", created_at: "2026-12-18T10:00:00.000Z" } }} />);
    expect(screen.getByRole("button", { name: /Run now|Run requested/ }).hasAttribute("disabled")).toBe(true);
  });
});
