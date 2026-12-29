import type { BoardChatEntry, BoardOverview } from "@ops-hub/client";
import { describe, expect, it } from "vitest";
import { limitChanges } from "@/lib/ops/limits";
import { canChat, chatRows, isPmCap, pendingProposal, pollMs, withSent, type PmChatData } from "@/lib/ops/pm-chat-shape";

const NOW = "2026-12-28T12:00:00.000Z";
const ago = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const entry = (seq: number, o: Partial<BoardChatEntry> = {}): BoardChatEntry => ({
  seq, board_id: "a", kind: "message", job_id: null, text: `m${seq}`, actor: "person:owner", created_at: ago(100 - seq), read_at: null, reply_to: null, proposal: null, ...o,
});
const reply = (seq: number, to: number, o: Partial<BoardChatEntry> = {}) => entry(seq, { kind: "log", actor: "pm", reply_to: to, ...o });
const data = (messages: BoardChatEntry[], capped = false): PmChatData => ({
  chat: { board: { id: "a", lane: "work", kind: "project", name: "A", mode: "managed", goal: "Old goal", state: "active" }, messages, memory: [], results: [] }, capped, readAt: NOW,
});
const texts = (d: PmChatData) => chatRows(d).map((r) => [r.role, r.kind, r.body.text]);

describe("chatRows", () => {
  it("puts a reply under its message, whatever came between, and a reply to an older message on its own", () => {
    expect(texts(data([reply(1, 0), entry(2, { read_at: ago(5) }), entry(3, { read_at: ago(5) }), reply(4, 2), reply(5, 3)]))).toEqual([
      ["console", "text", "m1"], ["owner", "text", "m2"], ["console", "text", "m4"], ["owner", "text", "m3"], ["console", "text", "m5"]]);
  });

  it("says what an unanswered message waits for", () => {
    const status = (d: PmChatData) => texts(d).find((r) => r[1] === "status")?.[2];
    expect(status(data([entry(1)]))).toMatch(/^Waiting for the PM/);
    expect(status(data([entry(1)], true))).toBe("The PM reached today's 20 runs. They reset at 00:00 UTC.");
    expect(status(data([entry(1, { read_at: ago(5) })]))).toMatch(/^The PM is working.*ended without an answer.*PM results/);
    expect(status(data([entry(1, { read_at: ago(90) })]))).toMatch(/^The PM read this.*ended without an answer.*PM results/);
    expect(status(data([entry(1, { read_at: ago(5) }), reply(2, 1)]))).toBeUndefined();
  });

  it("gives every row its own key", () => {
    const keys = chatRows(data([entry(1), entry(2), reply(3, 1)])).map((r) => r.seq);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

it("reads every 30 s while a reply may come soon, else every 5 min", () => {
  expect(pollMs(data([entry(1)]))).toBe(30_000);
  expect(pollMs(data([entry(1, { read_at: ago(5) })]))).toBe(30_000);
  expect(pollMs(data([entry(1, { read_at: ago(90) })]))).toBe(300_000);
  expect(pollMs(data([entry(1)], true))).toBe(300_000);
  expect(pollMs(data([entry(1), reply(2, 1)]))).toBe(300_000);
  expect(pollMs(data([]))).toBe(300_000);
});

it("only a managed project and a standing board have a PM to write to", () => {
  const b = (o: Partial<BoardOverview>) => ({ kind: "project", mode: "managed", state: "active", ...o }) as BoardOverview;
  expect(canChat(b({}))).toBe(true);
  expect(canChat(b({ kind: "standing", mode: null, state: null }))).toBe(true);
  expect(canChat(b({ mode: "classic" }))).toBe(false);
  expect(canChat(b({ state: "archived" }))).toBe(false);
});

it("knows the PM's daily cap from an open flag set today, UTC", () => {
  const flag = { kind: "helpmee" as const, reason: "PM limit: project manager: had its 20 runs today", set_at: "2026-12-28T00:00:01.000Z", cleared_at: null };
  const at = Date.parse(NOW);
  expect(isPmCap(flag, at)).toBe(true);
  expect(isPmCap({ ...flag, set_at: "2026-12-27T23:59:59.000Z" }, at)).toBe(false);
  expect(isPmCap({ ...flag, cleared_at: NOW }, at)).toBe(false);
  expect(isPmCap({ ...flag, kind: "question" }, at)).toBe(false);
  expect(isPmCap({ ...flag, reason: "Needs a token" }, at)).toBe(false);
});

it("withSent adds a message the read lacks, but not one that left the newest 30", () => {
  const seqs = (d: PmChatData, ...sent: number[]) => withSent(d, sent.map((s) => entry(s))).chat.messages.map((m) => m.seq);
  expect(seqs(data([entry(4)]), 5)).toEqual([4, 5]);
  expect(seqs(data([entry(4), entry(5)]), 5)).toEqual([4, 5]);
  expect(seqs(data([entry(40), entry(41)]), 5)).toEqual([40, 41]);
});

it("pendingProposal keeps the newest goal and the newest limits", () => {
  const limits = { rules: { money: "allow" as const }, notes: [] };
  expect(pendingProposal([reply(1, 0, { proposal: { goal: "One", limits } }), reply(2, 0, { proposal: { goal: "Two" } }), entry(3)])).toEqual({ goal: "Two", limits });
  expect(pendingProposal([entry(1), reply(2, 1)])).toEqual({});
});

it("limitChanges compares what holds: a rule the new list leaves out goes back to its default", () => {
  expect(limitChanges({ rules: { money: "allow", retry: "allow" }, notes: ["Keep", "Old"] }, { rules: { new_job: "ask" }, notes: ["Keep", "New"] })).toEqual({
    rules: [{ key: "money", label: "Spend money", from: "allow", to: "ask" }, { key: "new_job", label: "Start new jobs", from: "allow", to: "ask" }],
    added: ["New"], removed: ["Old"],
  });
  expect(limitChanges(null, { rules: { money: "ask" }, notes: [] })).toEqual({ rules: [], added: [], removed: [] });
});
