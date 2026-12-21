// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Job, Project, ProjectSection, Task } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { STATE_STATUS } from "@/components/work-mode/bits";
import { ProjectPane } from "@/components/work-mode/project-pane";
import { TasksPane } from "@/components/work-mode/tasks-pane";
import { ConsolePane } from "@/components/work-mode/console-pane";
import { Composer } from "@/components/work-mode/transcript";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import type { JobState } from "@/lib/ops/job-state";

const job = (over: Record<string, unknown> = {}): Job => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "Job", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], flow: "v3", flags: [], progress: [], ...over,
}) as Job;

async function jobPane(j: Job) {
  const { jobView } = await import("@/lib/ops/work-mode-board");
  const { JobPane } = await import("@/components/work-mode/job-pane");
  render(<JobPane initial={jobView(j)} />);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const isBusy = (b: HTMLElement) => {
  expect(b.getAttribute("aria-busy")).toBe("true");
  expect((b as HTMLButtonElement).disabled).toBe(true);
};

describe("job pane (step 3)", () => {
  it.each(Object.keys(STATE_STATUS) as JobState[])("a %s job shows a StatusChip with its state", async (state) => {
    await jobPane(job({ state }));
    const chip = screen.getByRole("banner").querySelector('[data-slot="status-chip"]');
    expect(chip?.textContent).toBe(state.replaceAll("_", " "));
  });

  it("a pending Approve is busy and disabled; Reject is disabled but not busy", async () => {
    await jobPane(job({ state: "awaiting_approval", handoff: "# H" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => isBusy(screen.getByRole("button", { name: "Approve" })));
    const reject = screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    expect(reject.hasAttribute("aria-busy")).toBe(false);
  });

  it("Reject without a note links the field to its error; typing clears it", async () => {
    await jobPane(job({ state: "awaiting_approval", handoff: "# H" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const alert = await screen.findByRole("alert");
    const note = screen.getByRole("textbox", { name: "Decision note" });
    expect(note.getAttribute("aria-invalid")).toBe("true");
    expect(note.getAttribute("aria-describedby")).toBe(alert.id);
    fireEvent.change(note, { target: { value: "why" } });
    expect(note.hasAttribute("aria-invalid")).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Cancel job is a danger button", async () => {
    await jobPane(job({ state: "building" }));
    expect(screen.getByRole("button", { name: "Cancel job" }).className).toContain("text-wm-red");
  });
});

describe("project pane (step 3)", () => {
  const section = (key: string, position: number, state: ProjectSection["state"]): ProjectSection => ({
    key, position, title: `Section ${key}`, summary: "", repo: "a/b", related_repos: [], depends_on: [], tries: 0, skipped_at: null,
    created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", state, job: null,
  });
  const project = {
    id: "p1", lane: "work", title: "Billing", proposal: "x", doc: "", doc_version: 1, drive: "auto", state: "active", repos: ["a/b"],
    idempotency_key: "k", created_by: "person:owner", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
    sections: [section("one", 0, "ready"), section("two", 1, "ready")], estimate: null, jobs: [], changes: [],
    usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 },
  } as unknown as Project;
  const page = () => render(<ProjectPane initial={{ project, cap: 50, share: null, schedules: [] }} />);

  it("the header status is a StatusChip", () => {
    page();
    expect(screen.getByRole("banner").querySelector('[data-slot="status-chip"]')?.textContent).toBe("active");
  });

  it("a picked section row is marked selected; the other is not", () => {
    page();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Section one" }));
    const rows = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem");
    expect(rows[0].getAttribute("data-selected")).toBe("true");
    expect(rows[1].hasAttribute("data-selected")).toBe(false);
  });

  it("a pending Pause is busy", async () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => isBusy(screen.getByRole("button", { name: "Pause" })));
    expect(screen.getByRole("button", { name: "Archive" }).hasAttribute("aria-busy")).toBe(false);
  });
});

describe("tasks pane (step 3)", () => {
  const task = (id: string, title: string): Task => ({
    id, source: "manual", source_id: id, lane: "personal", kind: "personal", title, url: null, due_at: null,
    estimate_min: null, status: "open", important: false, meta: {},
  }) as Task;

  it("a pending Done is busy on its own row only", async () => {
    render(<TasksPane groups={[{ title: "Today", tasks: [task("a", "Alpha"), task("b", "Beta")] }]} proposals={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Done: Alpha" }));
    await waitFor(() => isBusy(screen.getByRole("button", { name: "Done: Alpha" })));
    const other = screen.getByRole("button", { name: "Done: Beta" }) as HTMLButtonElement;
    expect(other.disabled).toBe(true);
    expect(other.hasAttribute("aria-busy")).toBe(false);
  });
});

describe("console and composer (step 3)", () => {
  const snap = (state: "idle" | "running"): ConsoleSnapshot => ({
    console: { lane: "work", terminal: 1, name: "Terminal 1", state, session_id: "s", reset_at: null, status: null, last_seq: 0, pending: { owner: false, events: 0 }, turn: null },
    messages: [],
  });

  it("a pending Stop is busy; Clear is not", async () => {
    render(<ConsolePane lane="work" initial={snap("running")} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => isBusy(screen.getByRole("button", { name: "Stopping…" })));
    expect(screen.getByRole("button", { name: "Clear" }).hasAttribute("aria-busy")).toBe(false);
  });

  it("a pending Clear is busy", async () => {
    render(<ConsolePane lane="work" initial={snap("idle")} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => isBusy(screen.getByRole("button", { name: "Clear" })));
  });

  it("the composer's Send is busy while sending", () => {
    render(<Composer id="c" label="Message" mic="the message" value="hi" onChange={() => {}} onSend={() => {}} sending canSend={false} error={null} placeholder="" />);
    isBusy(screen.getByRole("button", { name: "Sending…" }));
  });
});
