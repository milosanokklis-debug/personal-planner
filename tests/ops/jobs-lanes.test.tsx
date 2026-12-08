// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/jobs", useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const job = (id: string, over: Partial<Job> = {}): Job => ({
  id, lane: "personal", repo: "o/r", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("JobsLaneTabs", () => {
  it("Personal and Work tabs (no All), the active one marked, each with its accent", async () => {
    const { JobsLaneTabs } = await import("@/components/ops/jobs-lane-tabs");
    render(<JobsLaneTabs lane="work" />);
    const nav = screen.getByRole("navigation", { name: "Lane" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Personal", "Work"]);
    const [personal, work] = links;
    expect(personal.getAttribute("href")).toBe("/ops/jobs?lane=personal");
    expect(work.getAttribute("href")).toBe("/ops/jobs?lane=work");
    expect(work.getAttribute("aria-current")).toBe("page");
    expect(personal.getAttribute("aria-current")).toBeNull();
    expect(work.className).toContain("text-wm-blue");
    cleanup();
    render(<JobsLaneTabs lane="personal" />);
    const p = screen.getByRole("link", { name: "Personal" });
    expect(p.getAttribute("aria-current")).toBe("page");
    expect(p.className).toContain("text-wm-green");
  });
});

describe("JobRow lane badge", () => {
  it("shows the lane as a badge with the lane's accent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[job("w", { lane: "work" }), job("p")]} />);
    expect(screen.getByTestId("lane-w").textContent).toBe("work");
    expect(screen.getByTestId("lane-w").className).toContain("text-wm-blue");
    expect(screen.getByTestId("lane-p").className).toContain("text-wm-green");
  });
});

const device = (id: string, lane: "work" | "personal") => ({
  id, name: `Dev ${id}`, lane, public_key: "k", created_at: "2026-11-25T00:00:00.000Z", last_heartbeat: null, stale: true,
});

describe("per-tab jobs, stats and devices", () => {
  const jobs = [job("p1"), job("p2", { state: "draft" }), job("w1", { lane: "work", state: "failed" })];

  it("JobsPanel shows only the tab's jobs, and the stats count only them", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    const { rerender } = render(<JobsPanel initial={jobs} lane="personal" />);
    const titles = () => screen.queryAllByRole("link", { name: /^Job / }).map((a) => a.textContent);
    const stats = () => screen.getByRole("region", { name: "Job statistics" }).textContent ?? "";
    expect(titles()).toEqual(["Job p1", "Job p2"]);
    expect(stats()).toContain("Jobs per statedraft1building1Build");
    rerender(<JobsPanel initial={jobs} lane="work" />);
    expect(titles()).toEqual(["Job w1"]);
    expect(stats()).toContain("Jobs per statefailed1Build");
  });

  it("DevicesPanel shows only the tab's devices, including after a poll", async () => {
    const devices = [device("a", "personal"), device("b", "work")];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ devices: [...devices, device("c", "work")] })));
    const { DevicesPanel } = await import("@/components/ops/devices-panel");
    vi.useFakeTimers();
    const { rerender } = render(<DevicesPanel initial={devices} lane="work" />);
    const names = () => screen.getByRole("region", { name: "Devices" }).querySelectorAll("li span.font-medium");
    expect([...names()].map((n) => n.textContent)).toEqual(["Dev b"]);
    rerender(<DevicesPanel initial={devices} lane="personal" />);
    expect([...names()].map((n) => n.textContent)).toEqual(["Dev a"]);
    rerender(<DevicesPanel initial={devices} lane="work" />);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    vi.useRealTimers();
    expect([...names()].map((n) => n.textContent)).toEqual(["Dev b", "Dev c"]);
  });
});

describe("forms default to the tab's lane", () => {
  const posted = (fetchMock: ReturnType<typeof vi.fn>, url: string) =>
    fetchMock.mock.calls.filter(([u, init]) => u === url && (init as RequestInit | undefined)?.method === "POST").map(([, init]) => JSON.parse(String((init as RequestInit).body)));

  it("the coding form starts on the tab's lane and re-seeds after a tab switch", async () => {
    const f = vi.fn(async (url: string) => (url === "/api/ops/coding" ? Response.json({ id: "j1" }, { status: 201 }) : Response.json({ jobs: [] })));
    vi.stubGlobal("fetch", f);
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    const { rerender } = render(<JobsPanel initial={[]} lane="work" />);
    const form = () => within(screen.getByRole("form", { name: "New coding task" }));
    const lane = () => (form().getByLabelText("Lane") as HTMLSelectElement).value;
    expect(lane()).toBe("work");
    fireEvent.change(form().getByLabelText("Repo"), { target: { value: "o/r" } });
    fireEvent.change(form().getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(form().getByLabelText("Description"), { target: { value: "D" } });
    fireEvent.submit(screen.getByRole("form", { name: "New coding task" }));
    await waitFor(() => expect(posted(f, "/api/ops/coding")).toHaveLength(1));
    expect(posted(f, "/api/ops/coding")[0].lane).toBe("work");
    rerender(<JobsPanel initial={[]} lane="personal" />);
    expect(lane()).toBe("personal");
  });

  it("the device form starts on the tab's lane and re-seeds after a tab switch", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? Response.json({ id: "d9" }, { status: 201 }) : Response.json({ devices: [] })));
    vi.stubGlobal("fetch", f);
    const { DevicesPanel } = await import("@/components/ops/devices-panel");
    const { rerender } = render(<DevicesPanel initial={[]} lane="work" />);
    const lane = () => (screen.getByLabelText("Lane") as HTMLSelectElement).value;
    expect(lane()).toBe("work");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "pc" } });
    fireEvent.change(screen.getByLabelText(/Public key/), { target: { value: "k" } });
    fireEvent.submit(screen.getByRole("form", { name: "Register a device" }));
    await waitFor(() => expect(posted(f, "/api/ops/devices")).toHaveLength(1));
    expect(posted(f, "/api/ops/devices")[0].lane).toBe("work");
    rerender(<DevicesPanel initial={[]} lane="personal" />);
    expect(lane()).toBe("personal");
  });
});

describe("no v1 job form", () => {
  it("JobsPanel has no 'Create a job' form or v1 disclosure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[]} lane="work" />);
    expect(screen.queryByRole("form", { name: "Create a job" })).toBeNull();
    expect(screen.queryByText(/Queue a job directly/)).toBeNull();
    expect(screen.getAllByLabelText("Lane")).toHaveLength(1);
  });
});

describe("v3.58 JobsPanel without a repo", () => {
  it("a job without a repo shows the Qualifier label", async () => {
    const { JobsPanel } = await import("@/components/ops/jobs-panel");
    render(<JobsPanel initial={[job("n", { repo: null })]} />);
    expect(screen.getByText("repo: to be picked by the Qualifier")).toBeTruthy();
  });
});
