import type { BoardChatEntry, PmLogEntry } from "@ops-hub/client";
import { describe, expect, it } from "vitest";
import { entryWords, logPollMs, messageWaits, pmStatus, runsToday, withNewer, withOlder } from "@/lib/ops/pm-log-shape";
import { NOW, UNRECORDED, ago, boardLog, entry, health, message, running, step, waiting } from "./pm-log-fixtures";

const status = (...h: Parameters<typeof health>) => pmStatus(health(...h), NOW);
const words = (s: ReturnType<typeof pmStatus>) => [s.label, ...s.facts.map((f) => f.text)].join(" ");

describe("AC-5.1 the health line, the first match wins", () => {
  it("is not recorded yet without a state", () => {
    expect(pmStatus(UNRECORDED, NOW)).toEqual({ key: "unknown", label: "Not recorded yet", facts: [] });
  });

  it("does not respond when its PC is silent for over 10 minutes, whatever else is recorded", () => {
    expect(status({ running: running(5) }, { device_seen_at: ago(11) })).toMatchObject({ key: "silent", label: "Not responding", facts: [{ at: ago(11) }] });
    expect(status({}, { device_seen_at: ago(10) }).key).toBe("idle");
    expect(status({}, { device_seen_at: null }).key).toBe("idle"); // not recorded is no proof of silence
  });

  it("does not respond when a run goes on for over 60 minutes", () => {
    expect(status({ running: running(61) })).toMatchObject({ key: "silent", facts: [{ at: ago(61) }] });
    expect(status({ running: running(60) }).key).toBe("working");
  });

  it("does not respond when an event waits over 15 minutes and nothing explains it", () => {
    expect(status({ waiting: waiting(16) })).toMatchObject({ key: "silent", facts: [{ at: ago(16) }] });
    expect(status({ waiting: waiting(15) }).key).toBe("waiting");
    expect(status({ waiting: waiting(16), running: running(5) }).key).toBe("working");
    expect(status({ waiting: waiting(16), runs: 20 }).key).toBe("capped");
    expect(status({ waiting: waiting(16), hold: "usage" }).key).toBe("waiting");
    expect(status({ waiting: waiting(null) }).key).toBe("waiting");
  });

  it("works, with what it works on and since when", () => {
    expect(status({ running: running(5), runs: 20, waiting: waiting(3) })).toMatchObject({ key: "working", label: "Working now", facts: [{ text: "Job j1 failed." }, { at: ago(5) }] });
  });

  it("is at its daily limit on that UTC day only", () => {
    expect(words(status({ runs: 20, waiting: waiting(3, 2) }))).toMatch(/^At its daily limit .*00:00 UTC.*2 events wait/);
    expect(status({ runs: 20, runs_day: "2026-12-27" }).key).toBe("idle");
  });

  it("waits: how many, the oldest event, since when and what holds it", () => {
    expect(status({ waiting: waiting(3, 2) })).toMatchObject({ key: "waiting", label: "2 events wait", facts: [{ text: "Job j2 failed." }, { at: ago(3) }] });
    expect(words(status({ waiting: waiting(3) }))).toMatch(/^1 event waits/);
    expect(words(status({ waiting: waiting(null) }))).toContain("since an unknown time");
    const reasons = (["login", "usage", "blocked", "retry"] as const).map((hold) => status({ waiting: waiting(3), hold }).facts.at(-1)?.text);
    expect(new Set(reasons).size).toBe(4);
    expect(reasons[0]).toMatch(/sign/i);
    expect(reasons[1]).toMatch(/usage limit/);
  });

  it("is idle when nothing runs or waits", () => {
    expect(status().key).toBe("idle");
  });
});

it("AC-5.2 counts the runs of the UTC day it is now", () => {
  expect(runsToday(health().state!, NOW)).toBe(3);
  expect(runsToday(health({ runs_day: "2026-12-27" }).state!, NOW)).toBe(0);
  expect(runsToday(health({ runs_day: null, runs: 0 }).state!, NOW)).toBe(0);
});

describe("AC-5.3 what an entry says", () => {
  const label = (e: PmLogEntry) => entryWords(e).label;

  it("a run with an action, one without, one that failed and one of unknown result differ in words", () => {
    const labels = [{ outcome: "done", acted: true }, { outcome: "done", acted: false }, { outcome: "done", acted: null }, { outcome: "failed", acted: false }, { outcome: "stopped", acted: false }, { outcome: "unknown", acted: false }]
      .map((o) => label(step(1, "ended", o as Partial<PmLogEntry>)));
    expect(new Set(labels).size).toBe(6);
    expect(labels[1]).toBe("Run ended without an action");
    expect(labels[3]).toBe("Run failed");
  });

  it("each step, message, reply, action and issue has its own words", () => {
    const all = [step(1, "queued"), step(2, "started"), step(3, "ended", { outcome: "done", acted: true }), ...(["gone", "returned", "capped", "not_started"] as const).map((outcome) => step(4, "dropped", { outcome })),
      message(5, "Hi"), entry(6, { source: "reply" }), entry(7), entry(8, { text: "manager: escalate: Money is needed" })].map(label);
    expect(new Set(all).size).toBe(all.length);
    expect(all.at(-1)).toBe("Raised to you");
  });

  it("the hub's own marks are not in the text", () => {
    expect(entryWords(entry(7, { text: "manager: retry: Job j1" })).text).toBe("retry: Job j1");
    expect(entryWords(entry(8, { text: "manager: escalate: Money is needed" })).text).toBe("Money is needed");
    expect(entryWords(message(5, "manager: is this shown?")).text).toBe("manager: is this shown?");
  });

  it("only an entry that failed or needs the owner stands out", () => {
    expect([entryWords(step(1, "ended", { outcome: "failed" })).tone, entryWords(entry(2, { text: "manager: escalate: x" })).tone, entryWords(step(3, "queued")).tone]).toEqual(["bad", "owner", "plain"]);
  });
});

describe("AC-5.4 the newest page stays live beside older pages", () => {
  const seqs = (d: { entries: PmLogEntry[] }) => d.entries.map((e) => e.seq);
  const first = boardLog([entry(30), entry(29)], { older: "x-29" });

  it("adds newer entries once, newest first, and keeps the way to the older ones", () => {
    const next = withNewer(first, boardLog([entry(31), entry(30)], { health: health({ waiting: waiting(1) }), readAt: ago(-1) }));
    expect(seqs(next)).toEqual([31, 30, 29]);
    expect([next.older, next.newest, next.health.state?.waiting?.count]).toEqual(["x-29", "31", 1]);
  });

  it("a late report goes to its time, not on top", () => {
    expect(seqs(withNewer(first, boardLog([entry(31, { at: ago(70.5) })])))).toEqual([30, 31, 29]);
  });

  it("an answer that arrives after a newer one takes nothing back", () => {
    const newer = withNewer(first, boardLog([entry(31)], { health: health({ running: running(1) }), readAt: ago(-1) }));
    const late = withNewer(newer, boardLog([], { newest: "30", readAt: NOW }));
    expect([late.newest, late.readAt, late.health.state?.running?.job_id]).toEqual(["31", ago(-1), "j1"]);
  });

  it("older entries go below without a double and leave health and the newest cursor", () => {
    const next = withOlder(first, boardLog([entry(29), entry(28)], { older: null, newest: "99", health: UNRECORDED }));
    expect(seqs(next)).toEqual([30, 29, 28]);
    expect([next.older, next.newest, next.health]).toEqual([null, "30", first.health]);
  });
});

describe("AC-5.5 how often the open log reads", () => {
  const every = (h: ReturnType<typeof health>, entries: PmLogEntry[] = []) => logPollMs(boardLog(entries, { health: h }));

  it("every 30 s while something runs or waits, else every 5 minutes", () => {
    expect(every(health({ running: running(1) }))).toBe(30_000);
    expect(every(health({ waiting: waiting(1) }))).toBe(30_000);
    expect(every(health())).toBe(300_000);
    expect(every(UNRECORDED)).toBe(300_000);
    expect(logPollMs(null)).toBe(300_000);
  });

  it("every 5 minutes when nothing can move soon: the daily limit and a PM that does not respond", () => {
    expect(every(health({ waiting: waiting(1), runs: 20 }))).toBe(300_000);
    expect(every(health({ waiting: waiting(20) }))).toBe(300_000);
  });

  it("every 30 s for an hour after a message that nothing followed", () => {
    expect(every(health(), [message(99, "Hi")])).toBe(30_000);
    expect(every(health(), [message(98, "Hi"), entry(99)])).toBe(300_000);
    expect(every(health(), [message(1, "Hi")])).toBe(300_000);
    expect(every(health({ runs: 20 }), [message(99, "Hi")])).toBe(300_000);
  });

  it("a lane reads as often as its busiest board", () => {
    const lane = { lane: "work" as const, entries: [], older: null, newest: "0", readAt: NOW, boards: [{ id: "A", name: "A", kind: "project" as const, health: health() }, { id: "B", name: "B", kind: "project" as const, health: health({ running: running(1) }) }] };
    expect(logPollMs(lane)).toBe(30_000);
    expect(logPollMs({ ...lane, boards: lane.boards.slice(0, 1) })).toBe(300_000);
  });
});

it("AC-5.6 says what each unanswered message waits for, by the time it was sent", () => {
  const m = (seq: number, o: Partial<BoardChatEntry> = {}): BoardChatEntry => ({ seq, board_id: "A", kind: "message", job_id: null, text: "Hi", actor: "person:owner", created_at: ago(100 - seq), read_at: null, reply_to: null, proposal: null, ...o });
  const messages = [m(1, { read_at: ago(5) }), m(2, { read_at: ago(5) }), m(3, { kind: "log", reply_to: 1 }), m(4)];
  const waits = messageWaits(messages, "waiting");
  expect([...waits.keys()]).toEqual([ago(98), ago(96)]);
  expect(waits.get(ago(98))).toMatch(/^The PM read this/);
  expect(waits.get(ago(96))).toBe("Waiting for the PM.");
  expect(messageWaits(messages, "capped").get(ago(96))).toMatch(/daily limit.*00:00 UTC/);
});
