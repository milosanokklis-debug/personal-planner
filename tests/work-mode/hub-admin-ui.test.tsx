// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceUsage } from "@ops-hub/client";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/hub-admin", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
const page = vi.hoisted(() => ({ userId: "owner", hubCalls: 0, oldAuditHub: false }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: page.userId, email: "x@x.test", name: null, picture: null }) }));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/ops/owner", () => ({ opsOwnerId: () => "owner" }));
vi.mock("@/lib/ops/work-mode-page", () => ({
  FAILURE_TEXT: { unavailable: "The hub is unavailable." },
  pageSidebarView: async () => "projects",
  sidebarBoard: async () => ({ board: { lane: "hub", repos: [], projects: [] } }),
}));
vi.mock("@/lib/ops/hub-admin", async () => {
  const f = await import("../fixtures/hub-admin");
  const ok = <T,>(value: T) => {
    page.hubCalls++;
    return Promise.resolve({ ok: true as const, value });
  };
  return {
    loadAdminHealth: () => Promise.resolve({ ok: false as const, reason: "unavailable" as const }),
    loadAdminUsage: () => ok(f.usageFixture()),
    loadAllUsageWindows: () => ok([]),
    loadAuditors: () => ok(page.oldAuditHub ? null : f.auditorsFixture()),
    loadFindings: () => ok(page.oldAuditHub ? null : f.findingsFixture()),
    loadSweeps: () => ok(page.oldAuditHub ? null : f.sweepsFixture()),
  };
});

import HubAdminPage from "@/app/(work-mode)/ops/work-mode/hub-admin/page";
import { AgentsPanel, CostPanel, HealthPanel, PcPanel } from "@/components/work-mode/hub-admin-panels";
import { HubAdminPane } from "@/components/work-mode/hub-admin-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { NOT_FOUND, NOW, emptyHealthFixture, emptyUsageFixture, healthFixture, usageFixture } from "../fixtures/hub-admin";

let urls: string[] = [];
let answer: (url: URL) => Response = () => Response.json(NOT_FOUND, { status: 404 });
beforeEach(() => {
  urls = [];
  answer = (u) => Response.json({ value: usageFixture(u.searchParams.get("by") as "agent", u.searchParams.get("range") as "7d") });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(u);
    return answer(new URL(u, "http://localhost"));
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const full = { value: usageFixture("agent", "7d") };
const region = (name: string) => screen.getByRole("region", { name });

describe("Agents panel", () => {
  it("shows a row per agent with runs, cost, success rate and minutes per run", () => {
    render(<AgentsPanel initial={full} />);
    const row = within(region("Agents")).getByRole("row", { name: /ops-builder/ });
    expect(row.textContent).toContain("75%");
    expect(row.textContent).toContain("$12.50");
    expect(within(row).getByRole("img", { name: /ops-builder cost per day/ })).toBeTruthy();
    expect(within(region("Agents")).getByRole("button", { name: "7d" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("makes the scrolling table reachable by keyboard", () => {
    render(<AgentsPanel initial={full} />);
    const scroller = within(region("Agents")).getByRole("table").parentElement as HTMLElement;
    expect(scroller.getAttribute("tabindex")).toBe("0");
  });

  it("with no runs, or an old hub, it shows No data yet.", () => {
    render(<AgentsPanel initial={{ value: emptyUsageFixture() }} />);
    expect(within(region("Agents")).getByText("No data yet.")).toBeTruthy();
    cleanup();
    render(<AgentsPanel initial={{ value: null }} />);
    expect(within(region("Agents")).getByText("No data yet.")).toBeTruthy();
  });

  it("a range switch loads that range, showing Loading meanwhile; a 503 shows an alert and Cost still renders", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    vi.mocked(fetch).mockImplementationOnce(async (u) => {
      urls.push(String(u));
      await held;
      return answer(new URL(String(u), "http://localhost"));
    });
    render(<><AgentsPanel initial={full} /><CostPanel initial={full} /></>);
    fireEvent.click(within(region("Agents")).getByRole("button", { name: "30d" }));
    expect(within(region("Agents")).getByText("Loading…")).toBeTruthy();
    release();
    expect((await within(region("Agents")).findByRole("alert")).textContent).toBe("The hub is unavailable.");
    expect(urls).toEqual(["/api/ops/hub-admin/usage?by=agent&range=30d"]);
    expect(within(region("Cost")).queryByRole("alert")).toBeNull();
    expect(within(region("Cost")).getByRole("row", { name: /ops-builder/ })).toBeTruthy();
  });
});

describe("Cost panel", () => {
  it("shows the total, each key's cost and share, and the daily cost bars", () => {
    render(<CostPanel initial={full} />);
    const cost = region("Cost");
    expect(cost.textContent).toContain("$17.00");
    const row = within(cost).getByRole("row", { name: /ops-builder/ });
    expect(row.textContent).toContain("$12.50");
    expect(row.textContent).toContain("74%");
    expect(within(cost).getByRole("img", { name: /Cost per day/ })).toBeTruthy();
  });

  it("a year of daily bars gets a short label: the days, the total and the highest day", () => {
    render(<CostPanel initial={{ value: usageFixture("agent", "1y") }} />);
    const bars = within(region("Cost")).getByRole("img", { name: /Cost per day/ });
    expect(bars.getAttribute("aria-label")).toMatch(/^Cost per day, 365 days to today: \$17\.00 in total, highest .+ \$9\.50$/);
  });

  it("clicking 30d fetches by=agent&range=30d; clicking repo fetches by=repo", async () => {
    render(<CostPanel initial={full} />);
    const cost = region("Cost");
    fireEvent.click(within(cost).getByRole("button", { name: "30d" }));
    await waitFor(() => expect(urls).toEqual(["/api/ops/hub-admin/usage?by=agent&range=30d"]));
    expect(within(cost).getByRole("button", { name: "30d" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(cost).getByRole("button", { name: "repo" }));
    await waitFor(() => expect(urls.at(-1)).toBe("/api/ops/hub-admin/usage?by=repo&range=30d"));
    expect(await within(cost).findByRole("row", { name: /acme\/api/ })).toBeTruthy();
  });

  it("an error answer shows its alert", () => {
    render(<CostPanel initial={{ error: "The hub refused the planner." }} />);
    expect(within(region("Cost")).getByRole("alert").textContent).toBe("The hub refused the planner.");
  });
});

const windows: DeviceUsage[] = [
  { device_id: "d-zeepo", device_name: "zeepo", lane: "work", source: "stream", observed_at: new Date(NOW - 60_000).toISOString(), updated_at: new Date(NOW).toISOString(),
    windows: { five_hour: { pct: 64, resets_at: null, status: "allowed" } } },
  { device_id: "d-home", device_name: "home-pc", lane: "personal", source: "statusline", observed_at: new Date(NOW - 60_000).toISOString(), updated_at: new Date(NOW).toISOString(),
    windows: { five_hour: { pct: 12, resets_at: null, status: null } } },
];

describe("PC panel", () => {
  it("shows each device with its current metrics and hourly sparklines, and the Claude windows of every lane", () => {
    render(<PcPanel health={{ value: healthFixture() }} windows={{ value: windows }} now={NOW} />);
    const pc = region("PC");
    const zeepo = within(pc).getByRole("listitem", { name: "zeepo" });
    expect(zeepo.textContent).toContain("42%");
    expect(zeepo.textContent).toContain("80 GB");
    expect(within(zeepo).getByRole("img", { name: /^zeepo CPU, last 168 hours: low \S+, high \S+, now \S+$/ })).toBeTruthy();
    expect(within(pc).getByRole("listitem", { name: "old-pc" }).textContent).toContain("No metrics yet.");
    const claude = region("Claude usage per PC");
    expect(within(claude).getByText("home-pc")).toBeTruthy();
    expect(within(claude).getByText("personal")).toBeTruthy();
    expect(within(claude).getByRole("meter", { name: "zeepo 5-hour window" })).toBeTruthy();
  });

  it("no devices, an old hub and a failed windows read each show their line", () => {
    render(<PcPanel health={{ value: emptyHealthFixture() }} windows={{ error: "The hub is unavailable." }} now={NOW} />);
    expect(within(region("PC")).getByText("No devices reported yet.")).toBeTruthy();
    expect(within(region("Claude usage per PC")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    cleanup();
    render(<PcPanel health={{ value: null }} windows={{ value: null }} now={NOW} />);
    expect(within(region("PC")).getByText("No data yet.")).toBeTruthy();
    expect(within(region("Claude usage per PC")).getByText("No data yet.")).toBeTruthy();
  });
});

describe("Health panel", () => {
  it("shows every part with its word, grouped; a stale device is red", () => {
    render(<HealthPanel health={{ value: healthFixture() }} now={NOW} />);
    const health = region("Health");
    expect(within(health).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Cron", "Devices", "Timers", "Outbox", "Feeds", "CI", "Auditors"]);
    const old = within(health).getByRole("listitem", { name: /old-pc/ });
    expect(old.textContent).toContain("red");
    expect(old.textContent).toContain("over 30 min");
    expect(within(health).getByRole("listitem", { name: /acme\/api ci/ }).textContent).toContain("red");
    expect(within(health).getByRole("listitem", { name: /^cron/ }).textContent).toContain("green");
  });

  it("empty feeds and CI show their lines", () => {
    render(<HealthPanel health={{ value: emptyHealthFixture() }} now={NOW} />);
    expect(within(region("Health")).getByText("No feeds reported yet.")).toBeTruthy();
    expect(within(region("Health")).getByText("No CI runs reported yet.")).toBeTruthy();
  });

  it("a health error shows only in the PC and Health panels", () => {
    const err = { error: "The hub is unavailable." };
    render(<><AgentsPanel initial={full} /><CostPanel initial={full} /><PcPanel health={err} windows={{ value: windows }} now={NOW} /><HealthPanel health={err} now={NOW} /></>);
    expect(within(region("PC")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(region("Health")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(region("Agents")).queryByRole("alert")).toBeNull();
    expect(within(region("Cost")).queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });

  it("shows Loading before the first answer", () => {
    render(<HealthPanel health={null} now={NOW} />);
    expect(within(region("Health")).getByText("Loading…")).toBeTruthy();
  });
});

describe("Admin page", () => {
  const board: LaneBoard = { lane: "hub", repos: [], projects: [] };

  it("the Hub rail has an Admin link; other lanes do not", () => {
    render(<WorkShell lane="hub" board={board}><p>page</p></WorkShell>);
    expect(screen.getAllByRole("link", { name: "Admin" })[0].getAttribute("href")).toBe("/ops/work-mode/hub-admin?lane=hub");
    cleanup();
    render(<WorkShell lane="personal" board={{ ...board, lane: "personal" }}><p>page</p></WorkShell>);
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("the pane lays out the Agents, Cost, PC, Health and D1 reads panels", () => {
    render(<HubAdminPane health={{ value: healthFixture() }} usage={full} windows={{ value: windows }} now={NOW} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("hub admin");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Agents", "Cost", "PC", "Claude usage per PC", "Health", "D1 reads"]);
  });

  it("health is read again every 60 s", async () => {
    vi.useFakeTimers();
    try {
      render(<HubAdminPane health={{ error: "The hub is unavailable." }} usage={full} windows={{ value: windows }} now={NOW} />);
      answer = () => Response.json({ value: healthFixture() });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(urls).toEqual(["/api/ops/hub-admin/health"]);
      expect(within(region("Health")).queryByRole("alert")).toBeNull();
      expect(within(region("PC")).getByRole("listitem", { name: "zeepo" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed health read keeps the last answer under the alert", async () => {
    vi.useFakeTimers();
    try {
      render(<HubAdminPane health={{ value: healthFixture() }} usage={full} windows={{ value: windows }} now={NOW} />);
      answer = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(within(region("Health")).getByRole("alert").textContent).toMatch(/Showing the last answer\.$/);
      expect(within(region("Health")).getByRole("listitem", { name: "old-pc" })).toBeTruthy();
      expect(within(region("PC")).getByRole("listitem", { name: "zeepo" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the owner gets the panels, each failure in its own panel", async () => {
    page.userId = "owner";
    render(await HubAdminPage());
    expect(within(region("Health")).getByRole("alert").textContent).toBe("The hub is unavailable.");
    expect(within(region("Agents")).getByRole("row", { name: /ops-builder/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Admin" })[0].getAttribute("aria-current")).toBe("page");
  });

  it("a non-owner gets the owner-only text and no hub read", async () => {
    page.userId = "guest";
    page.hubCalls = 0;
    render(await HubAdminPage());
    expect(screen.getByText("Only the owner sees the admin dashboard.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Agents" })).toBeNull();
    expect(page.hubCalls).toBe(0);
  });
});

describe("Admin page auditors", () => {
  afterEach(() => {
    page.oldAuditHub = false;
  });

  it("the owner gets the Auditors panel, the findings and the sweep history under the columns", async () => {
    page.userId = "owner";
    render(await HubAdminPage());
    expect(within(region("Auditors")).getByRole("listitem", { name: "hub-audit" })).toBeTruthy();
    expect(within(region("Findings")).getByRole("listitem", { name: "Builder turns per step doubled" })).toBeTruthy();
    expect(within(region("Sweep history")).getAllByRole("row")).toHaveLength(6);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent).slice(-3)).toEqual(["Auditors", "Findings", "Sweep history"]);
  });

  it("a hub before v3.42 shows the no-auditors line", async () => {
    page.userId = "owner";
    page.oldAuditHub = true;
    render(await HubAdminPage());
    expect(within(region("Auditors")).getByText("This hub has no auditors yet.")).toBeTruthy();
    expect(within(region("Auditors")).queryByRole("alert")).toBeNull();
  });

  it("a non-owner gets no auditor read", async () => {
    page.userId = "guest";
    page.hubCalls = 0;
    render(await HubAdminPage());
    expect(screen.queryByRole("region", { name: "Auditors" })).toBeNull();
    expect(page.hubCalls).toBe(0);
  });
});
