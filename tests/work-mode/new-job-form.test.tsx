// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { NewJobForm } from "@/components/work-mode/new-job-form";

let bodies: Record<string, unknown>[] = [];
beforeEach(() => {
  bodies = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "j9" }), { status: 201, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fill() {
  fireEvent.change(screen.getByLabelText("Repo"), { target: { value: "o/r" } });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "D" } });
}

describe("v3.25 new job drive", () => {
  it("AC-9.1 Auto is the default and sends no drive", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    expect((screen.getByRole("radio", { name: /auto/i }) as HTMLInputElement).checked).toBe(true);
    fill();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("drive");
  });

  it("AC-9.1 choosing Plan sends drive plan", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    fireEvent.click(screen.getByRole("radio", { name: /plan/i }));
    fill();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].drive).toBe("plan");
  });
});

describe("hub lane", () => {
  it("a hub 403 not_hub_repo shows the fixed message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "not_hub_repo" }, { status: 403 })));
    render(<NewJobForm lane="hub" repos={[]} />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    expect((await screen.findByRole("alert")).textContent).toBe("That repo is not on the hub repos list. The owner can add it under Hub repos.");
  });
});
