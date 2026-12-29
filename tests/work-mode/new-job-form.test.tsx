// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { NewJobForm } from "@/components/work-mode/new-job-form";

let bodies: Record<string, unknown>[] = [];
beforeEach(() => {
  localStorage.clear();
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

describe("talk to a stage agent", () => {
  it("shows the requested agent, posts it with plan drive and opens the job chat", async () => {
    render(<NewJobForm lane="hub" repos={[]} agent="ui-tokens" />);
    expect(screen.getByText(/Requested agent:/).textContent).toContain("ui-tokens");
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "D" } });
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ requested_agent: "ui-tokens", drive: "plan" });
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/job/j9#chat-title"));
  });

  it("a plain form posts no requested_agent", async () => {
    render(<NewJobForm lane="hub" repos={[]} />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("requested_agent");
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

describe("hub repo picker", () => {
  it("offers exactly the hub repos in a select", () => {
    render(<NewJobForm lane="hub" repos={["a/b", "c/d"]} restrictRepos />);
    const box = screen.getByRole("combobox", { name: "Repo" });
    expect(within(box).getAllByRole("option").map((o) => o.textContent)).toEqual(["Let the Qualifier pick", "a/b", "c/d"]);
  });

  it("says so when the hub repos list did not load", () => {
    render(<NewJobForm lane="hub" repos={null} restrictRepos />);
    expect(screen.getByRole("alert").textContent).toBe("Could not load the hub repos list.");
  });
});

describe("v3.58 no repo: the Qualifier picks it", () => {
  const fillText = () => {
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "D" } });
  };

  it("an empty repo still submits, and the body has no repo", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    fillText();
    const button = screen.getByRole("button", { name: /create draft/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("repo");
  });

  it("hub lane: Let the Qualifier pick is the default; picking a hub repo sends it", async () => {
    render(<NewJobForm lane="hub" repos={["a/b", "c/d"]} restrictRepos />);
    const box = screen.getByRole("combobox", { name: "Repo" }) as HTMLSelectElement;
    expect(box.value).toBe("");
    fillText();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("repo");
    fillText();
    fireEvent.change(box, { target: { value: "c/d" } });
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].repo).toBe("c/d");
  });
});

describe("v3.58 repo suggestions", () => {
  it("the unset-repo label is never offered as a repo", () => {
    const { container } = render(<NewJobForm lane="work" repos={["repo: to be picked by the Qualifier", "o/r"]} />);
    expect([...container.querySelectorAll("datalist option")].map((o) => o.getAttribute("value"))).toEqual(["o/r"]);
  });
});

describe("new job draft", () => {
  const stored = () => localStorage.getItem("wm-draft:new-job:hub");
  const NEW = { repo: "o/r", title: "T", description: "D", drive: "plan", priority: "2" };

  it("restores every field after a remount, follows another window, and is per lane", () => {
    const first = render(<NewJobForm lane="hub" repos={[]} />);
    fill();
    fireEvent.click(screen.getByRole("radio", { name: /plan/i }));
    first.unmount();
    expect(JSON.parse(stored()!)).toEqual(NEW);
    const again = render(<NewJobForm lane="hub" repos={[]} />);
    expect((screen.getByLabelText("Repo") as HTMLInputElement).value).toBe("o/r");
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("T");
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("D");
    expect((screen.getByRole("radio", { name: /plan/i }) as HTMLInputElement).checked).toBe(true);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "wm-draft:new-job:hub", newValue: JSON.stringify({ ...NEW, title: "From tab 2" }) })));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("From tab 2");
    again.unmount();
    render(<NewJobForm lane="work" repos={[]} />);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("");
  });

  it("is removed after a successful create and kept after a failed one", async () => {
    localStorage.setItem("wm-draft:new-job:hub", JSON.stringify(NEW));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "nope" }), { status: 500 })));
    const first = render(<NewJobForm lane="hub" repos={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await screen.findByRole("alert");
    first.unmount();
    expect(JSON.parse(stored()!)).toEqual(NEW);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "j9" }), { status: 201 })));
    const second = render(<NewJobForm lane="hub" repos={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    second.unmount();
    expect(stored()).toBeNull();
  });
});

describe("priority", () => {
  const priority = () => screen.getByLabelText("Priority") as HTMLSelectElement;
  const send = async () => {
    fill();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    return bodies[0].priority;
  };

  it("offers four levels in words, 2 Normal first, and sends 2 when untouched", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    expect([...priority().options].map((o) => o.text)).toEqual(["0 Critical", "1 Important", "2 Normal", "3 Nice to have"]);
    expect(priority().selectedOptions[0].text).toBe("2 Normal");
    expect(await send()).toBe(2);
  });

  it("sends the chosen priority and says what it is for", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    fireEvent.change(priority(), { target: { value: "0" } });
    expect(document.getElementById(priority().getAttribute("aria-describedby")!)!.textContent).toMatch(/hub or a lane down, security hole, data loss, wrong live data/i);
    expect(await send()).toBe(0);
  });

  it("a job for a stage agent carries it too", async () => {
    render(<NewJobForm lane="hub" repos={[]} agent="ui-tokens" />);
    fireEvent.change(priority(), { target: { value: "1" } });
    expect(await send()).toBe(1);
  });

  it("keeps the choice in the draft, and a draft from before it is 2", async () => {
    localStorage.setItem("wm-draft:new-job:work", JSON.stringify({ repo: "", title: "Old", description: "", drive: "auto" }));
    const first = render(<NewJobForm lane="work" repos={[]} />);
    await waitFor(() => expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Old"));
    expect(priority().value).toBe("2");
    fireEvent.change(priority(), { target: { value: "3" } });
    first.unmount();
    render(<NewJobForm lane="work" repos={[]} />);
    await waitFor(() => expect(priority().value).toBe("3"));
  });
});
