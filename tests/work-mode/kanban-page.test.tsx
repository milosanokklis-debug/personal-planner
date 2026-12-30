import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import KanbanBoardPage from "@/app/(work-mode)/ops/work-mode/kanban/[id]/page";

const h = vi.hoisted(() => ({
  kind: "project" as "project" | "standing",
  read: true,
  getProject: vi.fn(async () => ({ label: "ongoing", state: "active", kind: "coding", title: "Billing" })),
}));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/ops/hub", () => ({
  withHub: async (fn: (c: unknown) => Promise<unknown>) => (h.read ? { ok: true, value: await fn({ getProject: h.getProject }) } : { ok: false, reason: "unavailable" }),
}));
vi.mock("@/lib/ops/kanban", () => ({
  loadKanban: async () => ({ ok: true, value: { board: { board: { id: "p1", lane: "work", kind: h.kind, mode: null, state: "active" }, jobs: {} }, boards: [] } }),
}));
vi.mock("@/lib/ops/work-mode-page", () => ({ FAILURE_TEXT: {}, pageLane: async () => "work", pageOpenColumns: async () => [], pageSidebarView: async () => "projects", sidebarBoard: async () => ({}) }));

const pane = async () => {
  const shell = (await KanbanBoardPage({ params: Promise.resolve({ id: "p1" }), searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactNode }>;
  return (shell.props.children as ReactElement<{ project: unknown }>).props;
};

beforeEach(() => { h.kind = "project"; h.read = true; h.getProject.mockClear(); });

describe("the board page's project read", () => {
  it("reads a project board's project once and passes only what the controls need", async () => {
    expect((await pane()).project).toEqual({ label: "ongoing", state: "active", kind: "coding" });
    expect(h.getProject).toHaveBeenCalledTimes(1);
  });

  it("reads none for a standing board", async () => {
    h.kind = "standing";
    expect((await pane()).project).toBeNull();
    expect(h.getProject).not.toHaveBeenCalled();
  });

  it("a failed read leaves the board without the project", async () => {
    h.read = false;
    expect((await pane()).project).toBeNull();
  });
});
