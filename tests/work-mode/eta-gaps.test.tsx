// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import type { ProjectSummary } from "@ops-hub/client";
import { BoardPane } from "@/components/work-mode/board-pane";
import { DisplayProvider } from "@/components/work-mode/display";
import { EtaPlans } from "@/components/work-mode/eta";
import { ProjectsPane } from "@/components/work-mode/projects-pane";
import { clearKanban } from "@/lib/ops/kanban";
import { loadOverview } from "@/lib/ops/overview";
import type { Card } from "@/lib/ops/work-mode-overview";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const at = new Date(NOW - 20 * 60_000).toISOString();
const span = { lo: 30, hi: 60 };
const ETAS = { jobs: { b: { kind: "clock" as const, runs: [{ start: NOW - 20 * 60_000, span }], rest: { lo: 0, hi: 0 }, rough: false, basis: "sized at 30-60 min" } }, projects: {} };
const TEXT = "ETA ~3:10-3:40 PM EST";
const show = (ui: React.ReactNode) => render(<DisplayProvider zone="America/New_York" now={NOW}><EtaPlans value={ETAS}>{ui}</EtaPlans></DisplayProvider>);
const card: Card = { id: "b", title: "Job b", state: "building", column: "in_progress", group: "p1", repo: "acme/api", relatedRepos: [], prUrls: [], createdAt: at, closedAt: null };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  clearKanban();
  delete (globalThis as { __opsEtaReads?: unknown }).__opsEtaReads;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("AC-5.1 a project's timeline row shows the ETA and the open job beside it the full one", async () => {
  nav.query = "view=projects&project=p1&job=b";
  vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("/timeline") ? Response.json({ cards: [], capped: false }) : Response.json({ job: { ...card, prompt: "P", questions: [], flags: [], progress: [], created_at: at } }))));
  show(<BoardPane overview={{ lane: "work", capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }], cards: [card] }} period="30" routine={false} repos={[]} />);
  const panel = await screen.findByRole("complementary", { name: "Job b" });
  expect((await within(panel).findByTestId("eta-b")).textContent).toBe(`${TEXT} · sized at 30-60 min`);
  expect(screen.getAllByTestId("eta-b").filter((e) => !panel.contains(e)).map((e) => e.textContent)).toEqual([TEXT]);
});

it("AC-5.1 a running subjob in the Projects list shows its ETA", () => {
  nav.query = "";
  const project = { id: "p1", lane: "work", title: "Checkout", state: "active", drive: "auto", doc_version: 1, updated_at: at, change_seq: 0, sections: { total: 1, done: 0, failed: 0, active: 1, ready: 0, blocked: 0, skipped: 0 } } as ProjectSummary;
  const subjobs = { p1: [{ label: "Section a", jobs: [{ id: "b", title: "Job b", state: "building", estimate: null }] }] } as unknown as React.ComponentProps<typeof ProjectsPane>["initial"]["subjobs"];
  show(<ProjectsPane labels={null} initial={{ lane: "work", projects: [project], cap: 50, share: null, subjobs, next: {}, running: {} }} />);
  expect(screen.getByTestId("eta-b").textContent).toBe(TEXT);
});

it("AC-4.5 the overview keeps its jobs' ETAs and logs it when the projects are not read", async () => {
  for (const [k, v] of Object.entries({ OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" })) vi.stubEnv(k, v);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const job = { id: "b", lane: "work", repo: "acme/api", state: "building", attempts: 1, created_at: at, questions: [], flags: [], scheduled: null, progress: [{ id: "s", at, text: "builder started on x" }], estimate: { bucket: "M", reason: "r", basis_job_ids: [], low_confidence: false, min_minutes: 30, max_minutes: 60 } };
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const path = new URL(String(u)).pathname;
    return path === "/v1/jobs" ? Response.json([job]) : path === "/v1/boards" ? Response.json([]) : Response.json({ error: "boom", detail: "" }, { status: 500 });
  }));
  const r = await loadOverview();
  expect(r.ok && Object.keys(r.value.etas?.jobs ?? {})).toEqual(["b"]);
  expect(warn.mock.calls.flat().join(" ")).toMatch(/projects not read/);
});
