// @vitest-environment jsdom
import type { BoardChatEntry, BoardOverview } from "@ops-hub/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanPane } from "@/components/work-mode/kanban-pane";
import { OverviewPane } from "@/components/work-mode/overview-pane";
import type { PmChatData } from "@/lib/ops/pm-chat-shape";

const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

const NOW = "2026-12-28T12:00:00.000Z";
const board = (id: string, o: Partial<BoardOverview> = {}): BoardOverview => ({
  id, lane: "work", kind: "project", name: `Board ${id}`, mode: "managed", goal: "Old goal", state: "active", pm: null, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] },
  progress: { open: 0, running: 0, done: 0, total: 0 }, ...o,
});
const BOARDS = [board("A"), board("B"), board("C", { mode: "classic" }), board("S", { kind: "standing", mode: null, state: null, goal: null })];
const entry = (seq: number, o: Partial<BoardChatEntry> = {}): BoardChatEntry => ({
  seq, board_id: "A", kind: "message", job_id: null, text: `message ${seq}`, actor: "person:owner", created_at: NOW, read_at: null, reply_to: null, proposal: null, ...o,
});
const chat = (id: string, messages: BoardChatEntry[] = [], o: Partial<PmChatData["chat"]> = {}, capped = false): PmChatData => {
  const { lane, kind, name, mode, goal, state } = BOARDS.find((b) => b.id === id)!;
  return { chat: { board: { id, lane, kind, name, mode, goal, state }, messages, memory: [], results: [], ...o }, capped, readAt: NOW };
};

let answers: Record<string, () => Response | Promise<Response>>;
let sent: { path: string; method: string; body: unknown }[];
beforeEach(() => {
  localStorage.clear();
  sent = [];
  // a hub before v3.121: the chat as it was. The log: pm-log.test.tsx.
  const oldHub = () => Response.json({ error: "old_hub" }, { status: 503 });
  answers = { "GET /api/ops/pm/A/log": oldHub, "GET /api/ops/pm/B/log": oldHub, "GET /api/ops/pm/S/log": oldHub,
    "GET /api/ops/pm/A": () => Response.json(chat("A")), "GET /api/ops/pm/B": () => Response.json(chat("B")), "GET /api/ops/pm/S": () => Response.json(chat("S")) };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET") sent.push({ path, method, body: JSON.parse(String(init.body)) });
    return answers[`${method} ${path}`]?.() ?? new Promise<Response>(() => {});
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const overview = () => render(<OverviewPane initial={{ boards: BOARDS, readAt: NOW }} />);
const opener = (name: string) => within(screen.getByRole("article", { name })).getByRole("button", { name: `PM log of ${name}` });
const field = (name = "Board A") => screen.getByRole("textbox", { name: `Message to the PM of ${name}` }) as HTMLTextAreaElement;
const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
const log = () => screen.getByRole("log").textContent;
async function openA(messages?: BoardChatEntry[], o?: Partial<PmChatData["chat"]>, capped?: boolean) {
  if (messages) answers["GET /api/ops/pm/A"] = () => Response.json(chat("A", messages, o, capped));
  overview();
  fireEvent.click(opener("Board A"));
  await waitFor(() => expect(screen.queryByText(/^Loading /)).toBeNull());
}
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

describe("the PM chat", () => {
  it("reads nothing until it opens, and a classic project has none", () => {
    overview();
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual(["/api/ops/overview"]);
    expect(within(screen.getByRole("article", { name: "Board C" })).queryByRole("button")).toBeNull();
    expect(opener("Board S")).toBeTruthy();
  });

  it("a message goes only to the chosen board's PM; the other board shows neither the draft nor the message", async () => {
    answers["POST /api/ops/pm/A"] = () => Response.json(entry(5, { text: "Ship it" }), { status: 201 });
    await openA();
    type("Ship it");
    fireEvent.click(send());
    await waitFor(() => expect(log()).toContain("Ship it"));
    expect(sent).toEqual([{ path: "/api/ops/pm/A", method: "POST", body: { text: "Ship it" } }]);
    expect(field().value).toBe("");
    expect(log()).toContain("Waiting for the PM");
    type("Only for A");

    fireEvent.click(opener("Board B"));
    await screen.findByText("No messages yet.");
    expect(screen.getAllByRole("log")).toHaveLength(1);
    expect(field("Board B").value).toBe("");
    expect(log()).not.toContain("Ship it");
    fireEvent.click(opener("Board A"));
    await waitFor(() => expect(field().value).toBe("Only for A"));
  });

  it("text typed while a message is on its way stays", async () => {
    let arrive = (_: Response) => {};
    answers["POST /api/ops/pm/A"] = () => new Promise((r) => { arrive = r; });
    await openA();
    type("First");
    fireEvent.click(send());
    type("Second");
    await act(async () => arrive(Response.json(entry(5, { text: "First" }), { status: 201 })));
    await waitFor(() => expect(log()).toContain("First"));
    expect(field().value).toBe("Second");
  });

  it("the board page has the same chat, and a classic project's has none", async () => {
    const page = (b: BoardOverview) => <KanbanPane key={b.id} initial={{ board: { board: b, jobs: {} }, boards: BOARDS, readAt: NOW }} />;
    const { rerender } = render(page(BOARDS[0]));
    fireEvent.click(screen.getByRole("button", { name: "PM log of Board A" }));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    rerender(page(BOARDS[1]));
    expect(screen.queryByRole("log")).toBeNull();
    rerender(page(BOARDS[2]));
    expect(screen.queryByRole("button", { name: /PM log/ })).toBeNull();
  });

  it("shows what the PM noted and did beside the messages", async () => {
    const memory = (["decision", "preference", "open"] as const).map((kind, id) => ({ id, kind, text: `the ${kind}`, message_seq: null, actor: "pm", created_at: NOW }));
    await openA([entry(1, { read_at: NOW }), entry(2, { kind: "log", reply_to: 1, text: "Done.", actor: "pm" })], { memory, results: [{ seq: 1, job_id: "j1", text: "manager: retried the job", actor: "pm", created_at: NOW }] });
    for (const [title, text] of [["Decisions", "the decision"], ["Preferences", "the preference"], ["Open points", "the open"], ["PM results", "retried the job"]]) {
      expect(within(screen.getByRole("region", { name: title })).getByRole("listitem").textContent, title).toContain(text);
    }
    expect(within(screen.getByRole("region", { name: "PM results" })).getByRole("link").getAttribute("href")).toBe("/ops/work-mode/job/j1");
    expect(log()).toMatch(/message 1.*Done\./);
  });

  it("says that it loads, that the PM works and that it reached its daily runs", async () => {
    answers["GET /api/ops/pm/A"] = () => new Promise(() => {});
    overview();
    fireEvent.click(opener("Board A"));
    expect(await screen.findByText("Loading messages…")).toBeTruthy();
    cleanup();
    await openA([entry(1, { read_at: NOW })]);
    expect(log()).toContain("The PM is working");
    cleanup();
    await openA([entry(1)], {}, true);
    expect(log()).toContain("The PM reached today's 20 runs. They reset at 00:00 UTC.");
  });

  it("a failed send keeps the text and says why", async () => {
    await openA();
    type("Ship it");
    answers["POST /api/ops/pm/A"] = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    fireEvent.click(send());
    expect((await screen.findByText(/The hub is unavailable\./)).textContent).toContain("may have arrived");
    expect(field().value).toBe("Ship it");
    answers["POST /api/ops/pm/A"] = () => Response.json({ error: "owner_only", detail: "x" }, { status: 403 });
    fireEvent.click(send());
    expect(await screen.findByText("Only the owner can write to the PM.")).toBeTruthy();
    answers["POST /api/ops/pm/A"] = () => Response.json({ error: "bad_state", detail: "the project is archived" }, { status: 409 });
    fireEvent.click(send());
    expect(await screen.findByText("The hub refused this: the project is archived")).toBeTruthy();
    expect(field().value).toBe("Ship it");
  });

  it("offline: the messages stay, the text can be typed, sending waits", async () => {
    await openA([entry(1)]);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    type("Later");
    expect(send().disabled).toBe(true);
    expect(log()).toContain("message 1");
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(send().disabled).toBe(false);
  });

  it("a chat that cannot be read says why", async () => {
    answers["GET /api/ops/pm/A"] = () => Response.json({ error: "old_hub" }, { status: 503 });
    overview();
    fireEvent.click(opener("Board A"));
    await waitFor(() => expect(log()).toContain("The hub needs an update before this works."));
  });
});

describe("the PM chat log", () => {
  it("can be focused with the keyboard and shows where the focus is", async () => {
    await openA([entry(1)]);
    const box = screen.getByRole("log");
    expect(box.tabIndex).toBe(0);
    expect(box.classList).toContain("focus-visible:outline-2");
  });
});

describe("the PM's proposal", () => {
  const limits = { rules: { money: "allow" as const }, notes: ["Never on Fridays"] };
  const proposed = [entry(1, { read_at: NOW }), entry(2, { kind: "log", reply_to: 1, actor: "pm", text: "I suggest this.", proposal: { goal: "New goal", limits } })];
  const project = (l: unknown) => () => Response.json({ id: "A", goal: "Old goal", limits: l });

  it("shows what changes and saves it", async () => {
    answers["GET /api/ops/projects/A"] = project({ version: 1, rules: {}, notes: [] });
    answers["PATCH /api/ops/projects/A"] = () => {
      answers["GET /api/ops/pm/A"] = () => Response.json(chat("A", proposed, { board: { ...chat("A").chat.board, goal: "New goal" } }));
      answers["GET /api/ops/projects/A"] = project({ version: 2, ...limits });
      return Response.json({ id: "A" });
    };
    await openA(proposed);
    const p = within(await screen.findByRole("region", { name: "The PM proposes" }));
    await p.findByText("Never on Fridays");
    expect(p.getByText("Old goal")).toBeTruthy();
    expect(p.getByText("New goal")).toBeTruthy();
    expect(p.getByText("Spend money").closest("li")?.textContent).toBe("Spend money: asks you → allowed");
    fireEvent.click(p.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toEqual([{ path: "/api/ops/projects/A", method: "PATCH", body: { goal: "New goal", limits } }]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "The PM proposes" })).toBeNull());
    expect(nav.refresh).toHaveBeenCalled(); // the plan to approve shows the goal too
  });

  it("does not save over a goal that changed since it was shown", async () => {
    await openA([entry(1), entry(2, { kind: "log", reply_to: 1, text: "A goal.", proposal: { goal: "New goal" } })]);
    const p = within(await screen.findByRole("region", { name: "The PM proposes" }));
    answers["GET /api/ops/projects/A"] = () => Response.json({ id: "A", goal: "Goal from the phone", limits: null });
    fireEvent.click(p.getByRole("button", { name: "Save" }));
    expect((await p.findByRole("alert")).textContent).toContain("changed meanwhile");
    expect(sent).toEqual([]);
  });

  it("does not save over limits that changed since they were shown", async () => {
    answers["GET /api/ops/projects/A"] = project({ version: 1, rules: { money: "allow" }, notes: [] });
    await openA(proposed);
    const p = within(await screen.findByRole("region", { name: "The PM proposes" }));
    await p.findByText("Never on Fridays");
    expect(p.queryByText("Spend money")).toBeNull();
    answers["GET /api/ops/projects/A"] = project({ version: 2, rules: { money: "ask" }, notes: [] });
    fireEvent.click(p.getByRole("button", { name: "Save" }));
    expect((await p.findByRole("alert")).textContent).toContain("changed meanwhile");
    expect(p.getByText("Spend money")).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("a refused save keeps the proposal and says why", async () => {
    answers["GET /api/ops/projects/A"] = project(null);
    answers["PATCH /api/ops/projects/A"] = () => Response.json({ error: "owner_only", detail: "only the owner changes the goal" }, { status: 403 });
    await openA(proposed);
    const p = within(await screen.findByRole("region", { name: "The PM proposes" }));
    fireEvent.click(await p.findByRole("button", { name: "Save" }));
    expect((await p.findByRole("alert")).textContent).toContain("only the owner changes the goal");
    expect(p.getByText("New goal")).toBeTruthy();
  });

  it("offers no Save while the current limits are unknown", async () => {
    answers["GET /api/ops/projects/A"] = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    await openA(proposed);
    const p = within(await screen.findByRole("region", { name: "The PM proposes" }));
    expect((await p.findByRole("alert")).textContent).toContain("The hub is unavailable.");
    expect(p.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
