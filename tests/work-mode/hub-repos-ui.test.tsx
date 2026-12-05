// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { HubReposPane } from "@/components/work-mode/hub-repos-pane";
import { WorkShell } from "@/components/work-mode/shell";

let posts: { url: string; body: unknown }[] = [];
let answer: () => Response = () => Response.json({ repos: ["a/b", "c/d"] });
beforeEach(() => {
  posts = [];
  answer = () => Response.json({ repos: ["a/b", "c/d"] });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    posts.push({ url: u, body: JSON.parse(String(init?.body)) });
    return answer();
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Hub repos panel", () => {
  it("lists the repos; a non-owner gets no Add", () => {
    render(<HubReposPane repos={["a/b"]} isOwner={false} />);
    expect(within(screen.getByRole("list", { name: "Hub repos" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["a/b"]);
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("the owner's Add posts {repo} and refreshes", async () => {
    render(<HubReposPane repos={["a/b"]} isOwner />);
    fireEvent.change(screen.getByRole("textbox", { name: /repo/i }), { target: { value: "c/d" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: "/api/ops/hub-repos", body: { repo: "c/d" } });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
  });

  it("a hub 422 shows in an alert", async () => {
    answer = () => Response.json({ error: "invalid_repo" }, { status: 422 });
    render(<HubReposPane repos={[]} isOwner />);
    fireEvent.change(screen.getByRole("textbox", { name: /repo/i }), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toContain("invalid_repo");
  });
});

describe("Hub repos rail link", () => {
  const board: LaneBoard = { lane: "hub", repos: [], projects: [] };
  it("shows on the hub lane only", () => {
    render(<WorkShell lane="hub" board={board}><p>page</p></WorkShell>);
    expect(screen.getAllByRole("link", { name: "Hub repos" })[0].getAttribute("href")).toBe("/ops/work-mode/hub-repos?lane=hub");
    cleanup();
    render(<WorkShell lane="work" board={{ ...board, lane: "work" }}><p>page</p></WorkShell>);
    expect(screen.queryByRole("link", { name: "Hub repos" })).toBeNull();
  });
});
