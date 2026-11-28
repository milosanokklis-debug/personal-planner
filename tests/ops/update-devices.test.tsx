// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdateDevices } from "@/app/(app)/settings/update-devices";

type Reply = { status: number; body: unknown };
function stubFetch(post: Reply, get: Reply = { status: 200, body: { commands: [] } }) {
  const sent: Array<{ method: string; url: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    sent.push({ method, url });
    const r = method === "POST" ? post : get;
    return Response.json(r.body, { status: r.status });
  }));
  return sent;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Update all devices", () => {
  it("click POSTs and shows how many devices were asked", async () => {
    const sent = stubFetch({ status: 200, body: { commands: [{ id: "a" }, { id: "b" }] } });
    render(<UpdateDevices configured />);
    fireEvent.click(screen.getByRole("button", { name: "Update all devices" }));
    expect(await screen.findByText("Update requested for 2 devices")).toBeTruthy();
    expect(sent.filter((s) => s.method === "POST")).toEqual([{ method: "POST", url: "/api/ops/commands" }]);
  });

  it("shows the error when the request fails", async () => {
    stubFetch({ status: 503, body: { error: "hub_unavailable" } });
    render(<UpdateDevices configured />);
    fireEvent.click(screen.getByRole("button", { name: "Update all devices" }));
    expect(await screen.findByText(/Could not request the update: Hub unavailable/)).toBeTruthy();
  });

  it("lists recent commands as plain text, or says it couldn't load them", async () => {
    stubFetch({ status: 200, body: {} }, { status: 200, body: { commands: [{ id: "c1", device: "<b>pc</b>", state: "done", status: "ok", at: "2026-11-28T10:05:00.000Z" }] } });
    render(<UpdateDevices configured />);
    expect(await screen.findByText("<b>pc</b>")).toBeTruthy();
    expect(screen.getByText(/done · ok/)).toBeTruthy();
    cleanup();
    stubFetch({ status: 200, body: {} }, { status: 503, body: { error: "hub_unavailable" } });
    render(<UpdateDevices configured />);
    expect(await screen.findByText("Couldn't load recent updates.")).toBeTruthy();
  });

  it("hub not configured: the button is disabled with a notice and nothing is fetched", async () => {
    const sent = stubFetch({ status: 200, body: {} });
    render(<UpdateDevices configured={false} />);
    expect((screen.getByRole("button", { name: "Update all devices" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/hub is not configured/i)).toBeTruthy();
    await waitFor(() => expect(sent).toHaveLength(0));
  });
});
