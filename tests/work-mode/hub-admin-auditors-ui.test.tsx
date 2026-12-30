// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auditor } from "@ops-hub/client";
import { AuditorsPanel, FindingsList, SweepHistory } from "@/components/work-mode/hub-admin-auditors";
import { DEFAULT_ZONE, formatIn } from "@/lib/ops/zone";
import { NOW, auditorsFixture, findingsFixture, sweepsFixture } from "../fixtures/hub-admin";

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
    expect(text).toContain(formatIn(DEFAULT_ZONE, byKey("hub-audit").last_run_at!, "short"));
    expect(text).toContain(formatIn(DEFAULT_ZONE, byKey("hub-audit").next_run_at!, "short"));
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

  it("shows Target none for a stored target without an open run, and the linked target with one", () => {
    const target = (running: string | null) => ({ ...fixture, auditors: fixture.auditors.map((a) => (a.key === "agent-improver" ? { ...a, current_target: "x", running_job_id: running } : a)) });
    render(<AuditorsPanel initial={{ value: target(null) }} />);
    const fact = () => within(item("agent-improver")).getByText("Target").nextElementSibling!;
    expect(fact().textContent).toBe("none");
    cleanup();
    render(<AuditorsPanel initial={{ value: target("job-imp") }} />);
    expect(within(item("agent-improver")).getByRole("link", { name: "x" }).getAttribute("href")).toBe("/ops/work-mode/job/job-imp?lane=hub");
  });

  it("shows lane-sweep's sweep stats and no model cost; no runs yet without stats.sweep", () => {
    const lane = byKey("lane-sweep");
    render(<AuditorsPanel initial={{ value: fixture }} />);
    const text = item("lane-sweep").textContent!;
    expect(text).toContain(formatIn(DEFAULT_ZONE, lane.last_run_at!, "short"));
    expect(text).toContain("3 runs (2 scheduled, 1 early)");
    expect(text).toContain("3 items, 150.5 MB");
    expect(text).toContain("54% to 54%");
    expect(text).toContain("78% to 78%");
    expect(text).toContain("no model cost");
    expect(text).toContain("no model cost · fixes $0");
    expect(item("hub-audit").textContent).not.toContain("no model cost");
    cleanup();
    const none = { ...fixture, auditors: fixture.auditors.map((a) => (a.key === "lane-sweep" ? { ...a, stats: { ...a.stats, sweep: null } } : a)) };
    render(<AuditorsPanel initial={{ value: none }} />);
    expect(item("lane-sweep").textContent).toContain("no runs yet");
    expect(item("lane-sweep").textContent).toContain("no model cost");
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

  it("the planner's own owner_only answer shows the owner-only text too", async () => {
    answer = () => Response.json({ error: "owner_only" }, { status: 403 });
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(toggle("agent-audit"));
    expect((await within(item("agent-audit")).findByRole("alert")).textContent).toBe("Only the owner can change auditors.");
  });

  it("Run now says the run was requested once the hub answers", async () => {
    render(<AuditorsPanel initial={{ value: fixture }} />);
    expect(within(item("lane-sweep")).getByRole("status").textContent).toBe("");
    fireEvent.click(within(item("lane-sweep")).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(within(item("lane-sweep")).getByRole("status").textContent).toBe("Run requested."));
  });

  it("lists agent-improver with a filter and Run now sends {run_now:true}", async () => {
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(within(item("agent-improver")).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(sent).toEqual([{ url: "/api/ops/hub-admin/auditors/agent-improver", method: "PATCH", body: { run_now: true } }]));
  });

  it("Run now refused by the hub shows why next to the button, and no run requested", async () => {
    answer = () => Response.json({ error: "job_open: one of its jobs is still open" }, { status: 409 });
    render(<AuditorsPanel initial={{ value: fixture }} />);
    fireEvent.click(within(item("hub-audit")).getByRole("button", { name: "Run now" }));
    expect((await within(item("hub-audit")).findByRole("alert")).textContent).toBe("Not started: one of its jobs is still open.");
    expect(within(item("hub-audit")).getByRole("status").textContent).toBe("");
  });

  it("shows the hub's last skip reason and when, and nothing for an auditor never skipped", () => {
    const at = new Date(NOW - 600_000).toISOString();
    const skipped = { ...fixture, auditors: fixture.auditors.map((a) => (a.key === "hub-audit" ? { ...a, last_skip_reason: "selftest_failed" as const, last_skip_at: at } : a)) };
    render(<AuditorsPanel initial={{ value: skipped }} />);
    const text = within(item("hub-audit")).getByText("Skipped").parentElement!.textContent!;
    expect(text).toContain("its self-test failed");
    expect(text).toContain(formatIn(DEFAULT_ZONE, at, "short"));
    expect(within(item("agent-audit")).queryByText("Skipped")).toBeNull();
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

  describe("Test run", () => {
    const targetField = (key: string) => within(item(key)).getByRole("textbox", { name: `${key} test target` });
    const testButton = (key: string) => within(item(key)).getByRole("button", { name: "Test run" }) as HTMLButtonElement;

    it("an audit auditor has a target field and Test run; lane-sweep has none; a running auditor's is disabled", () => {
      render(<AuditorsPanel initial={{ value: fixture }} />);
      expect(targetField("agent-audit")).toBeTruthy();
      expect(testButton("agent-audit").disabled).toBe(true);
      fireEvent.change(targetField("agent-audit"), { target: { value: "agents/a.md" } });
      expect(testButton("agent-audit").disabled).toBe(false);
      fireEvent.change(targetField("hub-audit"), { target: { value: "agents/a.md" } });
      expect(testButton("hub-audit").disabled).toBe(true);
      expect(within(item("lane-sweep")).queryByRole("button", { name: "Test run" })).toBeNull();
      expect(within(item("lane-sweep")).queryByRole("textbox")).toBeNull();
    });

    it("agent-improver has a target field and Test run too", () => {
      render(<AuditorsPanel initial={{ value: fixture }} />);
      fireEvent.change(targetField("agent-improver"), { target: { value: "agents/a.md" } });
      expect(testButton("agent-improver").disabled).toBe(false);
    });

    it("posts {target} to the test route and links the started job", async () => {
      answer = () => Response.json({ id: "job-t1", auditor: "agent-audit", test_target: "agents/a.md" }, { status: 201 });
      render(<AuditorsPanel initial={{ value: fixture }} />);
      fireEvent.change(targetField("agent-audit"), { target: { value: "agents/a.md" } });
      fireEvent.click(testButton("agent-audit"));
      await waitFor(() => expect(within(item("agent-audit")).getByRole("link", { name: "test running" }).getAttribute("href")).toBe("/ops/work-mode/job/job-t1?lane=hub"));
      expect(sent).toEqual([{ url: "/api/ops/hub-admin/auditors/agent-audit/test", method: "POST", body: { target: "agents/a.md" } }]);
      expect(testButton("agent-audit").disabled).toBe(true);
    });

    it("shows the hub's refusal text", async () => {
      const why = "self-test is failing: rerun the self-test (opsctl audit selftest) first";
      answer = () => Response.json({ error: why }, { status: 409 });
      render(<AuditorsPanel initial={{ value: fixture }} />);
      fireEvent.change(targetField("agent-audit"), { target: { value: "agents/a.md" } });
      fireEvent.click(testButton("agent-audit"));
      await waitFor(() => expect(within(item("agent-audit")).getByRole("alert").textContent).toContain(why));
      expect(testButton("agent-audit").disabled).toBe(false);
    });

    it("says test running while the hub lists a running test", () => {
      const running = { ...fixture, auditors: fixture.auditors.map((a) => (a.key === "hub-audit" ? { ...a, running_test: true } : a)) };
      render(<AuditorsPanel initial={{ value: running }} />);
      expect(within(item("hub-audit")).getByRole("link", { name: "test running" }).getAttribute("href")).toBe("/ops/work-mode/job/job-w2?lane=hub");
      expect(item("agent-audit").textContent).not.toContain("test running");
    });
  });
});

const findings = findingsFixture(NOW);
const findingsRegion = () => screen.getByRole("region", { name: "Findings" });
const target = (t: string) => within(findingsRegion()).getByRole("listitem", { name: t });
const finding = (summary: string) => within(findingsRegion()).getByRole("listitem", { name: summary });

describe("Findings list", () => {
  it("groups findings under their target with state and an after-fix badge", () => {
    render(<FindingsList initial={{ value: findings }} />);
    const badges: [string, string][] = [
      ["Builder turns per step doubled", "Improved"],
      ["Builder cost per job above baseline", "No change"],
      ["Reviewer reads the whole repo", "Worse"],
      ["Builder reruns the full e2e suite each step", "Pending"],
      ["Qualifier turns grew 40% in a week", "Too few runs"],
    ];
    for (const [summary, badge] of badges) expect(within(finding(summary)).getByText(badge)).toBeTruthy();
    expect(within(target("agent:ops-builder")).getByRole("listitem", { name: "Builder turns per step doubled" })).toBeTruthy();
    expect(finding("Builder reruns the full e2e suite each step").textContent).toContain("fixing");
    expect(finding("Swap stays above 60% after sweeps").textContent).toContain("open");
    expect(finding("Swap stays above 60% after sweeps").textContent).toContain("no fix job");
  });

  it("renders an agent-improver enhance finding and a filter button for it", () => {
    render(<FindingsList initial={{ value: findingsFixture(NOW) }} />);
    expect(screen.getByText("Builder could reuse the repo graph before grepping")).toBeTruthy();
    expect(screen.getByRole("button", { name: "agent-improver" })).toBeTruthy();
  });

  it("links a finding's fix job and its PRs", () => {
    render(<FindingsList initial={{ value: findings }} />);
    const f = finding("Builder turns per step doubled");
    expect(within(f).getByRole("link", { name: /job-w4/ }).getAttribute("href")).toBe("/ops/work-mode/job/job-w4?lane=hub");
    const pr = within(f).getByRole("link", { name: "acme/api#27" });
    expect(pr.className).toContain("min-h-6");
    expect(within(f).getByRole("link", { name: /job-w4/ }).className).toContain("min-h-6");
    expect(pr.getAttribute("href")).toBe("https://github.com/acme/api/pull/27");
    expect(pr.getAttribute("target")).toBe("_blank");
    expect(pr.getAttribute("rel")).toBe("noreferrer");
    const two = finding("Builder cost per job above baseline");
    expect(within(two).getByRole("link", { name: "acme/api#12" })).toBeTruthy();
    expect(within(two).getByRole("link", { name: "acme/web#5" })).toBeTruthy();
  });

  it("shows the target notes under their target", () => {
    render(<FindingsList initial={{ value: findings }} />);
    expect(target("agent:ops-builder").textContent).toContain("Opus on purpose for critical jobs; judge cost per merged PR.");
    expect(target("repo:acme/web").textContent).toContain("e2e needs a browser; CI has none.");
  });

  it("a filter by auditor loads that auditor's findings", async () => {
    answer = () => Response.json({ value: { findings: findings.findings.filter((f) => f.auditor === "lane-sweep"), target_notes: [] } });
    render(<FindingsList initial={{ value: findings }} />);
    fireEvent.click(within(findingsRegion()).getByRole("button", { name: "lane-sweep" }));
    await waitFor(() => expect(within(findingsRegion()).queryByRole("listitem", { name: "Reviewer reads the whole repo" })).toBeNull());
    expect(sent[0].url).toBe("/api/ops/hub-admin/findings?auditor=lane-sweep");
    expect(finding("Swap stays above 60% after sweeps")).toBeTruthy();
  });

  it("says when the hub's cap of 200 came back; an old hub shows the no-auditors line", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ ...findings.findings[0], id: `x${i}` }));
    render(<FindingsList initial={{ value: { findings: many, target_notes: [] } }} />);
    expect(within(findingsRegion()).getByText(/showing the newest 200/)).toBeTruthy();
    cleanup();
    render(<FindingsList initial={{ value: null }} />);
    expect(within(findingsRegion()).getByText("This hub has no auditors yet.")).toBeTruthy();
  });
});

describe("Sweep history", () => {
  it("lists date, device, freed count and MB, marks dry runs, and totals the last 7 days", () => {
    render(<SweepHistory initial={{ value: sweepsFixture(NOW) }} names={{ "d-zeepo": "zeepo" }} now={NOW} />);
    const region = screen.getByRole("region", { name: "Sweep history" });
    const rows = within(region).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0].textContent).toContain(formatIn(DEFAULT_ZONE, sweepsFixture(NOW).sweeps[0].created_at, "short"));
    expect(rows[0].textContent).toContain("zeepo");
    expect(rows[0].textContent).toContain("4");
    expect(rows[0].textContent).toContain("513 MB");
    expect(rows[1].textContent).toContain("dry run");
    expect(rows[2].textContent).toContain("d-old");
    expect(region.textContent).toContain("641 MB freed in the last 7 days");
  });
});
