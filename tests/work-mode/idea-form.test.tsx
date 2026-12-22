// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Overview } from "@/lib/ops/work-mode-overview";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), query: "view=board" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/board", useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.query) }));
import { BoardPane } from "@/components/work-mode/board-pane";

const OV: Overview = {
  lane: "work", capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }],
  cards: [{ id: "i1", title: "Dark mode", state: "draft", column: "ideas", group: "o/web", repo: "o/web", relatedRepos: [], prUrls: [], createdAt: "2026-12-10T17:00:00Z", closedAt: null }],
};
let calls: { url: string; method?: string; body: Record<string, unknown> }[];
let answer: () => Response;
beforeEach(() => {
  calls = [];
  nav.query = "view=board";
  nav.push.mockReset();
  nav.refresh.mockReset();
  answer = () => Response.json({ id: "new" }, { status: 201 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, body: JSON.parse(String(init?.body)) });
    return answer();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (over: Partial<Overview> = {}, repos: string[] | null = ["o/api", "o/web"]) => render(<BoardPane overview={{ ...OV, ...over }} period="30" routine={false} repos={repos} />);
const ideas = () => within(screen.getByRole("region", { name: "Ideas" }));
const title = () => ideas().getByLabelText<HTMLInputElement>("Title");
const form = () => title().closest("form")!;

describe("Add idea", () => {
  it("sent twice quickly it uses one key and only the draft route; an empty note sends the title", async () => {
    show();
    fireEvent.change(title(), { target: { value: " Faster search " } });
    fireEvent.change(ideas().getByLabelText("Repo"), { target: { value: "o/api" } });
    fireEvent.submit(form());
    fireEvent.submit(form());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(new Set(calls.map((c) => c.body.idempotency_key)).size).toBe(1);
    expect(new Set(calls.map((c) => `${c.method} ${c.url}`))).toEqual(new Set(["POST /api/ops/coding"]));
    expect(calls[0].body).toMatchObject({ lane: "work", repo: "o/api", title: "Faster search", description: "Faster search" });
    expect(title().value).toBe("");
    expect(ideas().getByRole("status").textContent).toContain("Idea added");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("the next idea gets its own key, and its note when it has one", async () => {
    show();
    for (const t of ["One", "Two"]) {
      fireEvent.change(title(), { target: { value: t } });
      fireEvent.change(ideas().getByLabelText("Note (optional)"), { target: { value: `Note ${t}` } });
      fireEvent.submit(form());
      await waitFor(() => expect(title().value).toBe(""));
    }
    expect(calls.map((c) => c.body.description)).toEqual(["Note One", "Note Two"]);
    expect(calls[0].body.idempotency_key).not.toBe(calls[1].body.idempotency_key);
    expect(calls[0].body).not.toHaveProperty("repo");
  });

  it("a refused repo shows its error and keeps the text", async () => {
    answer = () => Response.json({ error: "not_hub_repo" }, { status: 422 });
    show({ lane: "hub" });
    fireEvent.change(title(), { target: { value: "Faster search" } });
    fireEvent.submit(form());
    expect((await ideas().findByRole("alert")).textContent).toContain("not on the hub repos list");
    expect(title().value).toBe("Faster search");
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("after a failed send the same text keeps its key and an edited one gets a new key", async () => {
    answer = () => Response.json({ error: "hub_unreachable" }, { status: 502 });
    show();
    const sendAndFail = async (text: string, nth: number) => {
      fireEvent.change(title(), { target: { value: text } });
      fireEvent.submit(form());
      await waitFor(() => { expect(calls).toHaveLength(nth); expect(ideas().getByRole("alert")).toBeTruthy(); });
    };
    await sendAndFail("Faster search", 1);
    await sendAndFail("Faster search", 2);
    await sendAndFail("Faster search on phones", 3);
    const keys = calls.map((c) => c.body.idempotency_key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("offers only the given repos, and says when the hub repos did not load", () => {
    show();
    expect([...ideas().getByLabelText<HTMLSelectElement>("Repo").options].map((o) => o.textContent)).toEqual(["No repo yet", "o/api", "o/web"]);
    cleanup();
    show({ lane: "hub" }, null);
    expect(ideas().getByRole("alert").textContent).toBe("Could not load the hub repos list.");
  });

  it("is on repo cards with that repo chosen, never on a hub project card", () => {
    nav.query = "";
    show();
    expect(within(screen.getByRole("article", { name: "o/web" })).getByLabelText<HTMLSelectElement>("Repo").value).toBe("o/web");
    expect(within(screen.getByRole("article", { name: "Checkout" })).queryByLabelText("Title")).toBeNull();
  });

  it("an idea card links to its job page to start it", () => {
    show();
    expect(ideas().getByRole("link", { name: "Turn into a job: Dark mode" }).getAttribute("href")).toBe("/ops/work-mode/job/i1");
    expect(calls).toEqual([]);
  });
});
