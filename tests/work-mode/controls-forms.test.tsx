// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Connection } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { HubReposPane } from "@/components/work-mode/hub-repos-pane";
import { NewJobForm } from "@/components/work-mode/new-job-form";
import { NewProjectForm } from "@/components/work-mode/new-project-form";
import { UsageCapField } from "@/components/work-mode/usage-cap-field";
import { ConnectionsPane } from "@/components/work-mode/connections-pane";
import { AuditorsPanel } from "@/components/work-mode/hub-admin-auditors";
import { NOW, auditorsFixture } from "../fixtures/hub-admin";

let answer: () => Promise<Response>;
const never = () => new Promise<Response>(() => {});
beforeEach(() => {
  localStorage.clear();
  answer = never;
  vi.stubGlobal("fetch", vi.fn(async () => answer()));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pending = (name: string | RegExp) => {
  const b = screen.getByRole("button", { name }) as HTMLButtonElement;
  expect(b.getAttribute("aria-busy")).toBe("true");
  expect(b.disabled).toBe(true);
  expect(b.className).toContain("min-h-11");
};

describe("form panes use the Work Mode controls (step 2)", () => {
  it("hub repos: a pending Add is busy; a refused repo marks the field invalid", async () => {
    render(<HubReposPane repos={[]} isOwner />);
    const field = screen.getByRole("textbox", { name: /repo/i });
    fireEvent.change(field, { target: { value: "x/y" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => pending("Adding…"));
    cleanup();
    answer = async () => Response.json({ error: "invalid_repo" }, { status: 422 });
    render(<HubReposPane repos={[]} isOwner />);
    fireEvent.change(screen.getByRole("textbox", { name: /repo/i }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: /repo/i }).getAttribute("aria-invalid")).toBe("true");
  });

  it("new job: a pending Create is busy; a repo the hub refuses marks the repo field invalid", async () => {
    render(<NewJobForm lane="work" repos={[]} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "t" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "d" } });
    expect(screen.getByRole("combobox", { name: "Repo" }).hasAttribute("aria-invalid")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => pending("Creating…"));
    cleanup();
    answer = async () => Response.json({ error: "not_hub_repo" }, { status: 422 });
    render(<NewJobForm lane="work" repos={[]} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "t" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "d" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("combobox", { name: "Repo" }).getAttribute("aria-invalid")).toBe("true");
  });

  it("new job: a repo list that did not load marks the repo select invalid", () => {
    render(<NewJobForm lane="hub" repos={null} restrictRepos />);
    expect(screen.getByRole("combobox", { name: "Repo" }).getAttribute("aria-invalid")).toBe("true");
  });

  it("new project: a pending Create project is busy", async () => {
    render(<NewProjectForm lane="work" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "t" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Proposal" }), { target: { value: "p" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => pending("Creating…"));
  });

  it("usage cap: a pending save is busy; a refused cap marks the field invalid", async () => {
    render(<UsageCapField lane="work" cap={20} share={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => pending("Saving…"));
    cleanup();
    answer = async () => Response.json({ error: "bad", field: "cap" }, { status: 422 });
    render(<UsageCapField lane="work" cap={20} share={null} />);
    const field = screen.getByRole("spinbutton");
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save cap" }));
    await screen.findByText(/must be a whole number/);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("connections: a pending re-test makes its button busy", async () => {
    const row: Connection = {
      device_id: "d-1", device_name: "zeepo", lane: "personal", name: "Figma", kind: "claude_ai_connector", state: "expired",
      detail: null, last_error: null, checked_at: "2026-12-16T10:00:00Z", changed_at: "2026-12-16T09:00:00Z",
      fix: { text: "reconnect", owner_only: true },
    } as Connection;
    render(<ConnectionsPane initial={[row]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test all" }));
    await waitFor(() => pending("Re-test all"));
  });

  it("auditors: a refused test run marks the target field invalid", async () => {
    const fixture = auditorsFixture(NOW);
    answer = async () => Response.json({ error: "bad_target" }, { status: 422 });
    render(<AuditorsPanel initial={{ value: fixture }} />);
    const key = fixture.auditors.find((a) => a.running_job_id === null && within(screen.getByRole("listitem", { name: a.key })).queryByRole("textbox"))!.key;
    const item = screen.getByRole("listitem", { name: key });
    const target = within(item).getByRole("textbox", { name: `${key} test target` });
    expect(target.hasAttribute("aria-invalid")).toBe(false);
    fireEvent.change(target, { target: { value: "agents/x.md" } });
    fireEvent.click(within(item).getByRole("button", { name: "Test run" }));
    await within(item).findByRole("alert");
    expect(within(item).getByRole("textbox", { name: `${key} test target` }).getAttribute("aria-invalid")).toBe("true");
  });
});
