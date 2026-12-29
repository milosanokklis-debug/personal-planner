// @vitest-environment jsdom
import type { BoardChatEntry, BoardOverview, PmLogEntry } from "@ops-hub/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanePmLogPane } from "@/components/work-mode/pm-log";
import { Chat } from "@/components/work-mode/pm-chat";
import type { BoardLogData, LaneLogData } from "@/lib/ops/pm-log-shape";
import { NOW, UNRECORDED, ago, boardInfo, boardLog, entry, health, message, running, step, waiting } from "./pm-log-fixtures";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const LOG = "/api/ops/pm/A/log";
const CHAT = "/api/ops/pm/A";
const chatEntry = (seq: number, o: Partial<BoardChatEntry> = {}): BoardChatEntry => ({
  seq, board_id: "A", kind: "message", job_id: null, text: "Ship it", actor: "person:owner", created_at: NOW, read_at: null, reply_to: null, proposal: null, ...o,
});
const chat = (messages: BoardChatEntry[] = [], o = {}) => ({
  chat: { board: boardInfo("A"), messages, memory: [{ id: 1, kind: "decision", text: "Keep it small", message_seq: null, actor: "pm", created_at: NOW }], results: [{ seq: 1, job_id: "j1", text: "manager: old result", actor: "pm", created_at: NOW }], ...o }, capped: false, readAt: NOW,
});

let answers: Record<string, () => Response | Promise<Response>>;
const reads = (path: string) => vi.mocked(fetch).mock.calls.filter(([p, init]) => p === path && (init?.method ?? "GET") === "GET").length;
beforeEach(() => {
  localStorage.clear();
  answers = { [`GET ${CHAT}`]: () => Response.json(chat()) };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => answers[`${init.method ?? "GET"} ${path}`]?.() ?? new Promise<Response>(() => {})));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const answer = (path: string, value: unknown) => { answers[`GET ${path}`] = () => Response.json(value); };
const box = () => screen.getByRole("log", { name: "PM log of Board A" });
const rows = () => within(box()).getAllByRole("listitem").map((r) => r.textContent ?? "");
async function open(entries: PmLogEntry[], o: Partial<BoardLogData> = {}) {
  answer(LOG, boardLog(entries, o));
  render(<Chat board={boardInfo("A")} heading="h2" />);
  await waitFor(() => expect(screen.queryByText("Loading the log…")).toBeNull());
}
/** The tab shows again: what is open reads at once. */
const showTab = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });

describe("AC-5.7 a board's log", () => {
  it("shows every kind of entry with its time, the newest on top, and a link to its job", async () => {
    await open([message(1, "Ship it"), step(2, "queued"), step(3, "started"), entry(4, { source: "reply", text: "I will." }), entry(5, { text: "manager: retry: Job j1", job_id: "j1" }),
      entry(6, { text: "manager: escalate: Money is needed" }), step(7, "ended", { outcome: "done", acted: true, started_at: ago(97) }), step(8, "ended", { outcome: "failed", acted: false }), step(9, "dropped", { outcome: "gone", job_id: null })]);
    const all = rows();
    expect(all).toHaveLength(9);
    expect(all.at(-1)).toContain("Ship it");
    expect(all.at(-2)).toContain("Job j1 failed.");
    expect(all[3]).toContain("Money is needed");
    for (const r of within(box()).getAllByRole("listitem")) expect(r.querySelector("time")?.dateTime).toMatch(/^2026-12-28T/);
    const links = within(box()).getAllByRole("link");
    expect(links).toHaveLength(5);
    expect(links.every((l) => l.getAttribute("href") === "/ops/work-mode/job/j1")).toBe(true);
    expect(screen.queryByText(/old result/)).toBeNull(); // the log has the PM's results
    expect(await screen.findByText("Keep it small")).toBeTruthy();
  });

  it("has the health line above it, with the last run and the runs of today", async () => {
    await open([], { health: health({ running: running(5) }) });
    const line = screen.getByRole("status", { name: "Is the PM working?" });
    expect(line.textContent).toMatch(/Working now.*Job j1 failed\..*Last run.*done.*3 of 20 runs today/);
    expect(within(box()).getByText("Nothing recorded yet.")).toBeTruthy();
    cleanup();
    await open([], { health: UNRECORDED });
    expect(screen.getByRole("status", { name: "Is the PM working?" }).textContent).toBe("Not recorded yet");
  });

  it("a new entry shows without a reload, read after the newest one, and the chat is read again only then", async () => {
    await open([entry(1)]);
    expect(reads(CHAT)).toBe(1);
    answer(`${LOG}?after=1`, boardLog([], { newest: "1" }));
    await showTab();
    await waitFor(() => expect(reads(`${LOG}?after=1`)).toBeGreaterThan(0));
    expect(reads(CHAT)).toBe(1);
    answer(`${LOG}?after=1`, boardLog([entry(2)], { health: health({ waiting: waiting(1) }), readAt: ago(-1) }));
    await showTab();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("entry 2");
    expect(screen.getByRole("status", { name: "Is the PM working?" }).textContent).toContain("1 event waits");
    await waitFor(() => expect(reads(CHAT)).toBe(2));
    expect(reads(LOG)).toBeLessThanOrEqual(2);
  });

  it("the chat does not poll while the log does", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open([message(99, "Ship it")]);
    answer(`${LOG}?after=99`, boardLog([], { newest: "99" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100_000); });
    expect(reads(`${LOG}?after=99`)).toBeGreaterThanOrEqual(3);
    expect(reads(CHAT)).toBe(1);
  });

  it("loads older entries below; a failed load says so and can be tried again", async () => {
    await open([entry(30), entry(29)], { older: "5-29" });
    answers[`GET ${LOG}?before=5-29`] = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    fireEvent.click(within(box()).getByRole("button", { name: "Load older" }));
    expect((await within(box()).findByRole("alert")).textContent).toContain("The hub is unavailable.");
    answer(`${LOG}?before=5-29`, boardLog([entry(29), entry(28)]));
    fireEvent.click(within(box()).getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().at(-1)).toContain("entry 28");
    expect(within(box()).queryByRole("button", { name: "Load older" })).toBeNull();
    expect(within(box()).queryByRole("alert")).toBeNull();
  });

  it("the owner's message shows in the log at once, with what it waits for", async () => {
    await open([entry(1)]);
    answers[`POST ${CHAT}`] = () => {
      answer(`${LOG}?after=1`, boardLog([message(2, "Ship it", { at: NOW })], { readAt: ago(-1) }));
      answer(CHAT, chat([chatEntry(9)]));
      return Response.json(chatEntry(9), { status: 201 });
    };
    fireEvent.change(screen.getByRole("textbox", { name: "Message to the PM of Board A" }), { target: { value: "Ship it" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(rows()[0]).toContain("Ship it"));
    await waitFor(() => expect(rows()[0]).toContain("Waiting for the PM."));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });

  it("a failed read keeps the log and says when it was read; a first one that fails says why", async () => {
    await open([entry(1)]);
    answers[`GET ${LOG}?after=1`] = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    await showTab();
    await waitFor(() => expect(box().textContent).toMatch(/The hub is unavailable\..*as read/));
    expect(rows()).toHaveLength(1);
    cleanup();
    answers[`GET ${LOG}`] = () => Response.json({ error: "hub_unavailable" }, { status: 503 });
    render(<Chat board={boardInfo("A")} heading="h2" />);
    await waitFor(() => expect(box().textContent).toBe("The hub is unavailable."));
  });

  it("an older hub that then goes down keeps the chat", async () => {
    answers[`GET ${LOG}`] = () => Response.json({ error: "old_hub" }, { status: 503 });
    answer(CHAT, chat([chatEntry(1)]));
    render(<Chat board={boardInfo("A")} heading="h2" />);
    expect(await screen.findByText("Ship it")).toBeTruthy();
    answers[`GET ${LOG}`] = () => Response.json({ error: "hub_down" }, { status: 503 });
    const before = reads(LOG);
    await showTab();
    await waitFor(() => expect(reads(LOG)).toBeGreaterThan(before));
    expect(screen.getByRole("log", { name: "Chat with the PM of Board A" }).textContent).toContain("Ship it");
  });

  it("a chat read that fails beside the log says so, and is tried again until it works", async () => {
    vi.useFakeTimers();
    answers[`GET ${CHAT}`] = () => Response.json({ error: "hub_down" }, { status: 503 });
    answer(LOG, boardLog([entry(1)]));
    render(<Chat board={boardInfo("A")} heading="h2" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByText(/^The PM's notes and proposal could not be read\./)).toBeTruthy();
    answer(CHAT, chat());
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByText("Keep it small")).toBeTruthy();
    expect(screen.queryByText(/could not be read/)).toBeNull();
    const read = reads(CHAT);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_200_000); });
    expect(reads(CHAT)).toBe(read);
  });

  it("an older hub still shows the chat with the PM's results", async () => {
    answers[`GET ${LOG}`] = () => Response.json({ error: "old_hub" }, { status: 503 });
    answer(CHAT, chat([chatEntry(9)]));
    render(<Chat board={boardInfo("A")} heading="h2" />);
    const old = await screen.findByRole("log", { name: "Chat with the PM of Board A" });
    await waitFor(() => expect(old.textContent).toContain("Ship it"));
    expect(screen.getByText(/old result/)).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Is the PM working?" })).toBeNull();
  });
});

describe("AC-6.1 the logs of a lane together", () => {
  const lane = (entries: PmLogEntry[], o: Partial<LaneLogData> = {}): LaneLogData => {
    const { older, newest, readAt } = boardLog(entries);
    return { lane: "work", entries: entries.toSorted((a, b) => b.seq - a.seq), older, newest, readAt, boards: [
      { id: "general-work", name: "General", kind: "standing", health: health({ runs: 20 }) }, { id: "p/1", name: "Billing", kind: "project", health: health({ running: running(2) }) }], ...o };
  };

  it("each board has its health line, and each entry names and links its board", () => {
    render(<LanePmLogPane initial={lane([entry(1, { board_id: "general-work", board_name: "General" }), step(2, "started", { board_id: "p/1", board_name: "Billing" })])} />);
    expect(screen.getByRole("heading", { level: 1, name: "PM logs" })).toBeTruthy();
    const boards = within(screen.getByRole("list", { name: "Is each PM working?" })).getAllByRole("listitem");
    expect(boards.map((b) => b.textContent)).toEqual([expect.stringMatching(/^General.*At its daily limit/), expect.stringMatching(/^Billing.*Working now/)]);
    const list = within(screen.getByRole("log", { name: "PM logs of the work lane" }));
    expect(list.getAllByRole("listitem").map((r) => r.textContent)).toEqual([expect.stringContaining("Billing"), expect.stringContaining("General")]);
    expect(list.getByRole("link", { name: "Billing" }).getAttribute("href")).toBe("/ops/work-mode/kanban/p%2F1");
  });

  it("reads its own lane after the newest entry", async () => {
    answer("/api/ops/pm/log?lane=work&after=1", lane([entry(2, { board_name: "Billing" })], { readAt: ago(-1) }));
    render(<LanePmLogPane initial={lane([entry(1, { board_name: "General" })])} />);
    await waitFor(() => expect(within(screen.getByRole("log")).getAllByRole("listitem")).toHaveLength(2));
  });

  it("a lane without a PM says so", () => {
    render(<LanePmLogPane initial={lane([], { boards: [] })} />);
    expect(screen.getByText("No board of this lane has a PM.")).toBeTruthy();
  });
});

describe("AC-6.2 the way to the lane's logs", () => {
  it("is on every Kanban page, for its lane", async () => {
    const { KanbanPane } = await import("@/components/work-mode/kanban-pane");
    const b: BoardOverview = { ...boardInfo("A"), lane: "personal", pm: null, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] }, progress: { open: 0, running: 0, done: 0, total: 0 } };
    render(<KanbanPane initial={{ board: { board: b, jobs: {} }, boards: [b], readAt: NOW }} />);
    expect(screen.getByRole("link", { name: "PM logs of the lane" }).getAttribute("href")).toBe("/ops/work-mode/kanban/log?lane=personal");
  });
});
