// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Connection, CredentialRequest } from "@ops-hub/client";
import { receiver } from "@ops-hub/client/seal";
import { afterEach, expect, it, vi } from "vitest";
import { CredentialForm } from "@/components/work-mode/credential-form";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("a value the hub did not take ends its request, so the device stops waiting", async () => {
  const row = { device_id: "d1", device_name: "pc-d1", lane: "personal", name: "personal-fake", kind: "mcp_server", state: "expired" } as Connection;
  const { publicKey } = await receiver();
  const open: CredentialRequest = { id: "c1", device_id: "d1", device_name: "pc-d1", name: "personal-fake", state: "open", public_key: publicKey, created_at: "2026-12-27T10:00:00Z", result: null };
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    bodies.push(b);
    return b.sealed ? Response.json({ error: "hub_unavailable" }, { status: 503 }) : Response.json(open);
  }));
  render(<CredentialForm row={row} others={[]} onDone={() => {}} />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Add credential/ })); });
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "made-up-key" } });
  fireEvent.click(screen.getByRole("button", { name: "Encrypt and send" }));
  expect((await screen.findByRole("alert")).textContent).toContain("The hub is unavailable");
  expect(bodies.at(-1)).toEqual({ id: "c1", cancel: true });
});
