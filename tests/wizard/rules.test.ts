// Interfaces pinned: essential_rules are written by saveStep("essentials", {rules:[{kind:"series"|"title"|"event", value, calendarId?, essential:boolean}]}) from @/lib/wizard.
// series value = Google recurringEventId or ICS UID (ics external_id is `${uid}:${iso}`). Existing fallbackClassify / applyExtraction / buildPlanFrame must honour them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { isClassLike } from "@/lib/triage/class-like";
import { fallbackClassify, applyExtraction } from "@/lib/triage";
import { getTriage } from "@/lib/triage/store";
import { itemHash } from "@/lib/triage/questions";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

const U = "u-rules";
const NOW = new Date("2026-02-02T09:00:00.000Z");
const setup = async () => {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, U);
  addAccount(db, U);
  const { saveStep } = await import("@/lib/wizard");
  return { db, pick: (rules: unknown[]) => saveStep(db, U, "essentials", { rules, events: [] }) };
};
const cls = (db: ReturnType<typeof openDb>, id: string) => getTriage(db, U, id)?.class;
const ext = (id: string, c: "essential" | "optional" | "noise") => ({ events: [{ event_id: id, class: c, reason: "m", confidence: 0.95 }], tasks: [], questions: [], profile_suggestions: [] });
const fixedTitles = (db: ReturnType<typeof openDb>) =>
  buildPlanFrame(db, U, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 3 * 86400000 }).input.fixed.map((f) => f.title);

describe("isClassLike (AC-2.2)", () => {
  it.each(["world-class", "AWS 101 webinar", "First-class upgrade", "Webinar: Python 101", "Class action lawsuit webinar 2026"])("AC-2.2 rejects %s", (t) => {
    expect(isClassLike({ title: t })).toBe(false);
  });
  it.each(["CS 101 Lecture", "Physics lab", "MATH 201", "Organic chemistry class", "Seminar: Ethics"])("AC-2.2 still accepts %s", (t) => {
    expect(isClassLike({ title: t })).toBe(true);
  });
});

describe("essential rules (AC-2.2)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });
  it("AC-2.2 a series pick applies to every instance, including ones synced later", async () => {
    const { db, pick } = await setup();
    const a = addEvent(db, U, { key: "a", title: "Study hall", start: "2026-02-02T20:00:00Z", raw: { recurringEventId: "rec-1", status: "cancelled" } });
    pick([{ kind: "series", value: "rec-1", essential: true }]);
    const later = addEvent(db, U, { key: "later", title: "Study hall", start: "2026-02-09T20:00:00Z", raw: { recurringEventId: "rec-1", attendees: [{ self: true, responseStatus: "declined" }] } });
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect([cls(db, a), cls(db, later)]).toEqual(["essential", "essential"]); // beats the cancelled/declined classifier hits
  });

  it("AC-2.2 ICS series pick matches by UID prefix of external_id", async () => {
    const { db, pick } = await setup();
    const id = addEvent(db, U, { key: "ics", title: "Choir", start: "2026-02-03T20:00:00Z", source: "ics", raw: { status: "cancelled" } });
    db.prepare("UPDATE events SET external_id=? WHERE id=?").run("uid-9:2026-02-03T20:00:00.000Z", id);
    pick([{ kind: "series", value: "uid-9", essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect(cls(db, id)).toBe("essential");
  });

  it("AC-2.2 a title rule applies across calendars and survives the LLM extractor", async () => {
    const { db, pick } = await setup();
    const a = addEvent(db, U, { key: "t1", title: "Team Standup", start: "2026-02-02T14:00:00Z" });
    const b = addEvent(db, U, { key: "t2", title: "team standup", start: "2026-02-03T14:00:00Z", cal: "cal-work" });
    pick([{ kind: "title", value: "team standup", essential: true }]);
    applyExtraction(db, U, { events: [...ext(a, "noise").events, ...ext(b, "optional").events], tasks: [], questions: [], profile_suggestions: [] } as never, loadEvents(db, U), NOW);
    expect([cls(db, a), cls(db, b)]).toEqual(["essential", "essential"]);
  });

  it("AC-2.2 explicit un-pick (essential 0) beats the class-like rule, fallback, LLM and planner frame", async () => {
    const { db, pick } = await setup();
    const id = addEvent(db, U, { key: "cs", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", raw: { recurringEventId: "rec-cs" } });
    expect(fixedTitles(db)).toContain("CS 101 Lecture");
    pick([{ kind: "series", value: "rec-cs", essential: false }]);
    expect(fixedTitles(db)).not.toContain("CS 101 Lecture");
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect(cls(db, id)).not.toBe("essential");
    applyExtraction(db, U, ext(id, "essential") as never, loadEvents(db, U), NOW);
    expect(cls(db, id)).not.toBe("essential");
  });

  it("AC-2.2 a single-event pick sticks to that event only", async () => {
    const { db, pick } = await setup();
    const a = addEvent(db, U, { key: "o1", title: "Coffee", start: "2026-02-02T15:00:00Z", raw: { status: "cancelled" } });
    const b = addEvent(db, U, { key: "o2", title: "Coffee", start: "2026-02-03T15:00:00Z", raw: { status: "cancelled" } });
    pick([{ kind: "event", value: a, essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect([cls(db, a), cls(db, b)]).toEqual(["essential", "noise"]);
  });

  it("AC-2.2 an answered triage row, cancelled instance and overflow skip still beat a wizard series pick", async () => {
    const { db, pick } = await setup();
    const answered = addEvent(db, U, { key: "ans", title: "Mixer", start: "2026-02-02T16:00:00Z", raw: { recurringEventId: "rec-m" } });
    const hidden = addEvent(db, U, { key: "hid", title: "Mixer", start: "2026-02-03T16:00:00Z", raw: { recurringEventId: "rec-m", status: "cancelled" } });
    const skipped = addEvent(db, U, { key: "skp", title: "Mixer", start: "2026-02-04T16:00:00Z", raw: { recurringEventId: "rec-m" } });
    const { markAnswered, upsertTriage, contentHash } = await import("@/lib/triage/store");
    const { createQuestion, answerQuestion } = await import("@/lib/triage/questions");
    upsertTriage(db, U, { eventId: answered, class: "noise", reason: "user", confidence: 1, contentHash: contentHash({ title: "Mixer", start: "2026-02-02T16:00:00Z", end: "2026-02-02T17:00:00Z" } as never) });
    markAnswered(db, U, answered, "noise");
    const q = createQuestion(db, U, { kind: "overflow", refType: "event", refId: skipped, prompt: "Skip?", itemHash: itemHash(db, U, "event", skipped) });
    answerQuestion(db, U, q!.id, "skip");
    pick([{ kind: "series", value: "rec-m", essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect(cls(db, answered)).toBe("noise"); // answered row wins
    expect(cls(db, hidden)).toBe("essential"); // pick beats the cancelled classifier hit...
    expect(fixedTitles(db)).not.toContain("Mixer"); // ...but cancelled/answered/skipped instances are all out of planning
    expect(fixedTitles(db)).toHaveLength(0);
  });

  it("AC-2.2 overflow skip keeps a picked series instance out of the plan", async () => {
    const { db, pick } = await setup();
    const skipped = addEvent(db, U, { key: "skp2", title: "Mixer", start: "2026-02-04T16:00:00Z", raw: { recurringEventId: "rec-n" } });
    const kept = addEvent(db, U, { key: "kept2", title: "Mixer", start: "2026-02-05T16:00:00Z", raw: { recurringEventId: "rec-n" } });
    const { createQuestion, answerQuestion } = await import("@/lib/triage/questions");
    const q = createQuestion(db, U, { kind: "overflow", refType: "event", refId: skipped, prompt: "Skip?", itemHash: itemHash(db, U, "event", skipped) });
    answerQuestion(db, U, q!.id, "skip");
    pick([{ kind: "series", value: "rec-n", essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect([cls(db, skipped), cls(db, kept)]).toEqual(["essential", "essential"]);
    expect(buildPlanFrame(db, U, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 5 * 86400000 }).input.fixed.map((f) => f.ref)).toEqual([kept]);
  });

  it("AC-2.2 picks are scoped by user and survive resync (event rows re-upserted)", async () => {
    const { db, pick } = await setup();
    addUser(db, "other");
    addAccount(db, "other");
    const mine = addEvent(db, U, { key: "m", title: "Weekly sync", start: "2026-02-02T14:00:00Z", raw: { recurringEventId: "rec-s", status: "cancelled" } });
    const theirs = addEvent(db, "other", { key: "o", title: "Weekly sync", start: "2026-02-02T14:00:00Z", raw: { recurringEventId: "rec-s", status: "cancelled" } });
    pick([{ kind: "series", value: "rec-s", essential: true }]);
    const { upsertEvent } = await import("@/lib/db");
    upsertEvent(db, { id: mine, user_id: U, source: "google", external_id: mine, title: "Weekly sync", start: "2026-02-02T14:00:00Z", end: "2026-02-02T15:00:00Z", raw: JSON.stringify({ recurringEventId: "rec-s", status: "cancelled" }) });
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    fallbackClassify(db, "other", loadEvents(db, "other"), NOW);
    expect(cls(db, mine)).toBe("essential");
    expect(getTriage(db, "other", theirs)?.class).toBe("noise");
  });
});

describe("explicit choice beats class-like (AC-2.2, decision B: explicit > class-like > classifier)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });
  const LEC = { key: "lec", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z" };
  const store = () => import("@/lib/triage/store");
  const cases: [string, (db: ReturnType<typeof openDb>, id: string) => Promise<void>][] = [
    ["answered noise row", async (db, id) => { const t = await store(); t.upsertTriage(db, U, { eventId: id, class: "noise", contentHash: "h" }); t.markAnswered(db, U, id, "noise"); }],
    ["answered optional row", async (db, id) => { const t = await store(); t.upsertTriage(db, U, { eventId: id, class: "optional", contentHash: "h" }); t.markAnswered(db, U, id, "optional"); }],
    ["triage_rules hit", async (db) => { (await store()).addRule(db, U, { titleNorm: "cs 101 lecture", class: "noise", origin: "user" }); }],
    ["overflow skip", async (db, id) => { const q = await import("@/lib/triage/questions"); q.answerQuestion(db, U, q.createQuestion(db, U, { kind: "overflow", refType: "event", refId: id, prompt: "Skip?", itemHash: itemHash(db, U, "event", id) })!.id, "skip"); }],
  ];
  it.each(cases)("AC-2.2 %s on a class-like title is not essential", async (_n, arrange) => {
    const { db } = await setup();
    const id = addEvent(db, U, LEC);
    expect(fixedTitles(db)).toContain("CS 101 Lecture");
    await arrange(db, id);
    expect(fixedTitles(db)).not.toContain("CS 101 Lecture");
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect(fixedTitles(db)).not.toContain("CS 101 Lecture");
  });
  it("AC-2.2 a cancelled class-like event is hidden from planning", async () => {
    const { db } = await setup();
    addEvent(db, U, { ...LEC, raw: { status: "cancelled" } });
    expect(fixedTitles(db)).not.toContain("CS 101 Lecture");
  });
  it("AC-2.2 a wizard pick essential:false is not essential even with a stored essential row", async () => {
    const { db, pick } = await setup();
    const id = addEvent(db, U, { ...LEC, raw: { recurringEventId: "rec-l" } });
    pick([{ kind: "event", value: id, essential: false }]);
    applyExtraction(db, U, ext(id, "essential") as never, loadEvents(db, U), NOW);
    expect(fixedTitles(db)).not.toContain("CS 101 Lecture");
  });
});

describe("resync and scoping of rules (AC-2.2)", () => {
  it("AC-2.2 a resync that changes title and time reopens triage and the series pick is still essential", async () => {
    const { db, pick } = await setup();
    const id = addEvent(db, U, { key: "rs", title: "Weekly sync", start: "2026-02-02T14:00:00Z", raw: { recurringEventId: "rec-r", status: "cancelled" } });
    pick([{ kind: "series", value: "rec-r", essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    const { markAnswered } = await import("@/lib/triage/store");
    expect(cls(db, id)).toBe("essential");
    markAnswered(db, U, id, "essential");
    const before = getTriage(db, U, id)!.content_hash;
    const { upsertEvent } = await import("@/lib/db");
    upsertEvent(db, { id, user_id: U, source: "google", external_id: id, title: "Team sync (moved)", start: "2026-02-02T18:00:00Z", end: "2026-02-02T19:00:00Z", raw: JSON.stringify({ recurringEventId: "rec-r", status: "cancelled" }) });
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    expect(getTriage(db, U, id)!.content_hash).not.toBe(before); // triage reopened for the changed event
    expect(cls(db, id)).toBe("essential");
  });

  it("AC-2.2 title rules and calendar-restricted rules are scoped per user and per calendar", async () => {
    const { db, pick } = await setup();
    addUser(db, "other"); addAccount(db, "other");
    const raw = { status: "cancelled" };
    const mainMine = addEvent(db, U, { key: "c1", title: "Office hours", start: "2026-02-02T14:00:00Z", raw });
    const workMine = addEvent(db, U, { key: "c2", title: "Office hours", start: "2026-02-03T14:00:00Z", cal: "cal-work", raw });
    const workTheirs = addEvent(db, "other", { key: "c3", title: "Office hours", start: "2026-02-03T14:00:00Z", cal: "cal-work", raw });
    pick([{ kind: "title", value: "office hours", calendarId: `cal-work-${U}`, essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    fallbackClassify(db, "other", loadEvents(db, "other"), NOW);
    expect([cls(db, mainMine), cls(db, workMine)]).toEqual(["noise", "essential"]);
    expect(getTriage(db, "other", workTheirs)?.class).toBe("noise");
    pick([{ kind: "title", value: "office hours", essential: true }]);
    fallbackClassify(db, U, loadEvents(db, U), NOW);
    fallbackClassify(db, "other", loadEvents(db, "other"), NOW);
    expect([cls(db, mainMine), cls(db, workMine)]).toEqual(["essential", "essential"]);
    expect(getTriage(db, "other", workTheirs)?.class).toBe("noise");
  });
});
