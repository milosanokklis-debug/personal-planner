// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { NewProjectForm } from "@/components/work-mode/new-project-form";

let bodies: Record<string, unknown>[] = [];
beforeEach(() => {
  localStorage.clear();
  bodies = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "p9" }), { status: 201, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("v3.58 new project without repos", () => {
  it("submits with no repos: the Qualifier picks them", async () => {
    render(<NewProjectForm lane="hub" />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Proposal"), { target: { value: "P" } });
    const button = screen.getByRole("button", { name: /create project/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].repos).toEqual([]);
  });
});

describe("new project draft", () => {
  const stored = () => localStorage.getItem("wm-draft:new-project:hub");
  const FIELDS = { title: "T", proposal: "P", repos: "o/r" };
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

  it("restores every field after a remount, follows another window, and is per lane", () => {
    const first = render(<NewProjectForm lane="hub" />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Proposal"), { target: { value: "P" } });
    fireEvent.change(screen.getByLabelText(/^Repos/), { target: { value: "o/r" } });
    first.unmount();
    expect(JSON.parse(stored()!)).toEqual({ ...FIELDS, mode: "classic" });
    const again = render(<NewProjectForm lane="hub" />);
    expect([value("Title"), value("Proposal"), (screen.getByLabelText(/^Repos/) as HTMLInputElement).value]).toEqual(["T", "P", "o/r"]);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "wm-draft:new-project:hub", newValue: JSON.stringify({ ...FIELDS, proposal: "From tab 2" }) })));
    expect(value("Proposal")).toBe("From tab 2");
    again.unmount();
    render(<NewProjectForm lane="work" />);
    expect(value("Title")).toBe("");
  });

  it("is removed after a successful create and kept after a failed one", async () => {
    localStorage.setItem("wm-draft:new-project:hub", JSON.stringify(FIELDS));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "nope" }), { status: 500 })));
    const first = render(<NewProjectForm lane="hub" />);
    fireEvent.click(screen.getByRole("button", { name: /create project/i }));
    await screen.findByRole("alert");
    first.unmount();
    expect(JSON.parse(stored()!)).toEqual(FIELDS);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "p9" }), { status: 201 })));
    const second = render(<NewProjectForm lane="hub" />);
    fireEvent.click(screen.getByRole("button", { name: /create project/i }));
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    second.unmount();
    expect(stored()).toBeNull();
  });
});

describe("new project mode", () => {
  const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
  const create = async () => {
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Proposal"), { target: { value: "P" } });
    fireEvent.click(screen.getByRole("button", { name: /create project/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
  };

  it("always posts the mode it shows: classic when the choice is left alone, managed when AI-managed is chosen", async () => {
    const first = render(<NewProjectForm lane="hub" />);
    expect(radio("Classic").checked).toBe(true);
    await create();
    expect(bodies[0].mode).toBe("classic");
    first.unmount();
    bodies = [];
    render(<NewProjectForm lane="hub" />);
    fireEvent.click(radio("AI-managed"));
    await create();
    expect(bodies[0].mode).toBe("managed");
    await waitFor(() => expect(localStorage.getItem("wm-draft:new-project:hub")).toBeNull());
  });

  it("describes each choice and keeps it in the draft, also when the texts are blank", () => {
    const first = render(<NewProjectForm lane="hub" />);
    expect(radio("AI-managed").getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(radio("AI-managed").getAttribute("aria-describedby")!)?.textContent).toContain("within limits you approve");
    fireEvent.click(radio("AI-managed"));
    first.unmount();
    render(<NewProjectForm lane="hub" />);
    expect(radio("AI-managed").checked).toBe(true);
  });

  it("loads a draft saved before the mode existed, with Classic selected", () => {
    localStorage.setItem("wm-draft:new-project:hub", JSON.stringify({ title: "Old", proposal: "P", repos: "" }));
    render(<NewProjectForm lane="hub" />);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Old");
    expect(radio("Classic").checked).toBe(true);
  });

  it("preselects the owner's default, and posts classic explicitly when it is chosen over a managed default", async () => {
    render(<NewProjectForm lane="hub" defaultMode="managed" />);
    expect(radio("AI-managed").checked).toBe(true);
    fireEvent.click(radio("Classic"));
    await create();
    expect(bodies[0].mode).toBe("classic");
  });

  it("keeps the mode of a stored draft when the default changed, and counts an untouched form as blank", () => {
    localStorage.setItem("wm-draft:new-project:hub", JSON.stringify({ title: "Old", proposal: "P", repos: "", mode: "classic" }));
    const first = render(<NewProjectForm lane="hub" defaultMode="managed" />);
    expect(radio("Classic").checked).toBe(true);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Proposal"), { target: { value: "" } });
    fireEvent.click(radio("AI-managed"));
    first.unmount();
    expect(localStorage.getItem("wm-draft:new-project:hub")).toBeNull();
  });

  it("keeps Classic for a draft saved before the mode existed, whatever the default is now", () => {
    localStorage.setItem("wm-draft:new-project:hub", JSON.stringify({ title: "Old", proposal: "P", repos: "" }));
    render(<NewProjectForm lane="hub" defaultMode="managed" />);
    expect(radio("Classic").checked).toBe(true);
  });
});
