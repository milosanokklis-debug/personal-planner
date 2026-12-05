// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auditor } from "@ops-hub/client";
import { AuditorsPanel } from "@/components/work-mode/hub-admin-auditors";
import { shortDateTime } from "@/components/work-mode/bits";
import { NOW, auditorsFixture } from "../fixtures/hub-admin";

type Sent = { url: string; method: string; body: unknown };
let sent: Sent[] = [];
let answer: (s: Sent) => Response | Promise<Response>;
const fixture = auditorsFixture(NOW);
const byKey = (k: string) => fixture.auditors.find((a) => a.key === k)!;

beforeEach(() => {
  sent = [];
  // The hub's answer: the auditor with the patch applied (run_now changes nothing visible here).
  answer = (s) => {
    const key = s.url.split("/").pop()!;
    const b = s.body as Partial<Auditor> & { kill_switch?: boolean };
    if (key === "auditors") return Response.json({ ...fixture, kill_switch: b.kill_switch });
    return Response.json({ ...byKey(key), ...b, run_now: undefined });
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const s = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(s);
    return answer(s);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const panel = () => screen.getByRole("region", { name: "Auditors" });
const item = (key: string) => within(panel()).getByRole("listitem", { name: key });
const toggle = (key: string) => within(item(key)).getByRole("switch", { name: key });
const killSwitch = () => within(panel()).getByRole("switch", { name: "Kill switch" });

describe("Auditors panel", () => {
  it("shows each auditor's toggle, cadence, runs, target, fix jobs, cost and self-test", () => {
    render(<AuditorsPanel initial={{ value: fixture }} />);
    expect(toggle("agent-audit").getAttribute("aria-checked")).toBe("false");
    expect(toggle("hub-audit").getAttribute("aria-checked")).toBe("true");
    const hub = item("hub-audit");
    expect(within(hub).getByRole("button", { name: "daily" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(item("lane-sweep")).getByRole("button", { name: "hourly" }).getAttribute("aria-pressed")).toBe("true");
    const text = hub.textContent!;
    expect(text).toContain(shortDateTime(byKey("hub-audit").last_run_at!));
    expect(text).toContain(shortDateTime(byKey("hub-audit").next_run_at!));
    expect(text).toContain("agent:ops-builder");
    expect(text).toContain("3 started / 2 merged");
    expect(text).toContain("$14.75");
    expect(text).toContain("fixes $9.50");
    expect(text).toContain("failed");
    expect(text).toContain("baseline query timed out");
    expect(item("agent-audit").textContent).toContain("passed");
    expect(item("agent-audit").textContent).toContain("not scheduled");
    expect(item("lane-sweep").textContent).toContain("not run yet");
    expect(within(hub).getByRole("link", { name: "agent:ops-builder" }).getAttribute("href")).toBe("/ops/work-mode/job/job-w2?lane=hub");
    expect(killSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("the toggle sends {enabled:false}, is disabled meanwhile and shows the hub's answer", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const plain = answer;
    answer = async (s) => {
      await held;
      return plain(s);
    };
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(toggle("hub-audit"));
    await waitFor(() => expect((toggle("hub-audit") as HTMLButtonElement).disabled).toBe(true));
    expect(toggle("hub-audit").getAttribute("aria-checked")).toBe("true");
    expect(sent).toEqual([{ url: "/api/ops/hub-admin/auditors/hub-audit", method: "PATCH", body: { enabled: false } }]);
    release();
    await waitFor(() => expect(toggle("hub-audit").getAttribute("aria-checked")).toBe("false"));
    expect((toggle("hub-audit") as HTMLButtonElement).disabled).toBe(false);
  });

  it("a failed PATCH keeps the old value and shows the error", async () => {
    answer = () => Response.json({ error: "boom" }, { status: 500 });
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(toggle("hub-audit"));
    expect((await within(item("hub-audit")).findByRole("alert")).textContent).toBe("Failed: boom");
    expect(toggle("hub-audit").getAttribute("aria-checked")).toBe("true");
  });

  it("a hub that refuses the planner shows the owner-only text", async () => {
    answer = () => Response.json({ error: "hub_unauthorized" }, { status: 503 });
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(toggle("agent-audit"));
    expect((await within(item("agent-audit")).findByRole("alert")).textContent).toBe("Only the owner can change auditors.");
  });

  it("changing the cadence sends {cadence}; Run now sends {run_now:true}", async () => {
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(within(item("agent-audit")).getByRole("button", { name: "monthly" }));
    await waitFor(() => expect(within(item("agent-audit")).getByRole("button", { name: "monthly" }).getAttribute("aria-pressed")).toBe("true"));
    expect(sent[0]).toEqual({ url: "/api/ops/hub-admin/auditors/agent-audit", method: "PATCH", body: { cadence: "monthly" } });
    fireEvent.click(within(item("lane-sweep")).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ url: "/api/ops/hub-admin/auditors/lane-sweep", method: "PATCH", body: { run_now: true } });
  });

  it("the kill switch asks first, then sends {kill_switch:true} and shows Auditors paused; turning it off does not ask", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(killSwitch());
    expect(sent).toHaveLength(0);
    fireEvent.click(killSwitch());
    await waitFor(() => expect(killSwitch().getAttribute("aria-checked")).toBe("true"));
    expect(sent).toEqual([{ url: "/api/ops/hub-admin/auditors", method: "PATCH", body: { kill_switch: true } }]);
    expect(within(panel()).getByText("Auditors paused")).toBeTruthy();
    fireEvent.click(killSwitch());
    await waitFor(() => expect(killSwitch().getAttribute("aria-checked")).toBe("false"));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(sent[1].body).toEqual({ kill_switch: false });
    expect(within(panel()).queryByText("Auditors paused")).toBeNull();
  });

  it("an old hub shows the no-auditors line", () => {
    render(<AuditorsPanel initial={{ value: null }} />);
    expect(within(panel()).getByText("This hub has no auditors yet.")).toBeTruthy();
    expect(within(panel()).queryByRole("alert")).toBeNull();
  });
});
