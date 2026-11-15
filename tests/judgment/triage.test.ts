import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { addPriority } from "@/lib/memory/priorities";
import { createMemory } from "@/lib/memory";
import { applyExtraction, applyRules, buildExtractorContext, fallbackClassify, selectForExtraction } from "@/lib/triage";
import { listQuestions } from "@/lib/triage/questions";
import { addRule, getTriage, markAnswered } from "@/lib/triage/store";
import { logTask, upsertSourceTodo } from "@/lib/todos/store";
import { EXTRACTION, NOW, addAccount, addEmail, addEvent, addUser, loadEvents, seedWeek } from "../fixtures/judgment/week";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

const A = "u-a";
const B = "u-b";
function fresh() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addUser(db, B);
  return db;
}
const cls = (db: ReturnType<typeof fresh>, id: string) => getTriage(db, A, id);

describe("AC-4.1 extractor classification", () => {
  it("AC-4.1 each mixed-week event lands in the expected class with reason and confidence", () => {
    const db = fresh();
    seedWeek(db, A);
    applyExtraction(db, A, EXTRACTION, loadEvents(db, A));
    const want: Record<string, string> = {
      class: "essential", shift: "essential", exam: "essential", meeting: "essential", club: "optional", webinar: "optional",
      declined: "noise", dup: "noise", ooo: "noise", newsletter: "noise", office: "essential",
    };
    for (const [k, c] of Object.entries(want)) {
      const t = cls(db, `ev-${k}`);
      expect(t?.class, k).toBe(c);
      expect(t?.reason, k).toBeTruthy();
      expect(typeof t?.confidence, k).toBe("number");
    }
    expect(cls(db, "ev-exam")?.confidence).toBeCloseTo(0.98);
  });

  it("AC-4.1 with the extractor failing, fallbackClassify: essential / noise / assumed-fixed per D6", () => {
    const db = fresh();
    seedWeek(db, A);
    setProfile(db, A, { job: "barista at Bean Co" });
    fallbackClassify(db, A, loadEvents(db, A));
    for (const k of ["class", "shift", "exam", "meeting", "mine"]) expect(cls(db, `ev-${k}`)?.class, k).toBe("essential");
    for (const k of ["declined", "dup", "ooo"]) expect(cls(db, `ev-${k}`)?.class, k).toBe("noise");
    for (const k of ["office", "club", "webinar", "newsletter"]) {
      expect(cls(db, `ev-${k}`)?.class, k).toBe("essential");
      expect(cls(db, `ev-${k}`)?.confidence, k).toBeCloseTo(0.3);
    }
    expect(cls(db, "ev-class")?.reason).toBeTruthy();
  });

  it("AC-4.1 fallback keeps one copy of a cross-calendar duplicate and is per user", () => {
    const db = fresh();
    seedWeek(db, A);
    fallbackClassify(db, A, loadEvents(db, A));
    expect(cls(db, "ev-class")?.class).toBe("essential");
    expect(cls(db, "ev-dup")?.class).toBe("noise");
    expect(db.prepare("SELECT count(*) n FROM event_triage WHERE user_id=?").get(B)).toEqual({ n: 0 });
  });
});

describe("AC-4.1 fallback rules and noise", () => {
  it("AC-4.1 a triage rule wins over the fallback heuristics", () => {
    const db = fresh();
    seedWeek(db, A);
    addRule(db, A, { calendarId: "cal-main-u-a", titleNorm: "Office Hours", class: "essential", origin: "user" });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(cls(db, "ev-office")?.class).toBe("essential");
    expect(cls(db, "ev-club")?.class).toBe("essential");
  });
  it("AC-4.1 fallback treats cancelled events and others' holidays/holds as noise", () => {
    const db = fresh();
    addAccount(db, A);
    const cancelled = addEvent(db, A, { key: "cxl", title: "Team lunch", start: "2026-02-03T17:00:00Z", raw: { status: "cancelled", organizer: { self: true } } });
    const holiday = addEvent(db, A, { key: "hol", title: "Alex holiday", start: "2026-02-04T00:00:00Z", end: "2026-02-05T00:00:00Z", raw: { status: "confirmed", eventType: "outOfOffice", organizer: { self: false, email: "alex@x.test" } } });
    const hold = addEvent(db, A, { key: "hold", title: "Hold: Sam", start: "2026-02-04T15:00:00Z", raw: { status: "confirmed", transparency: "transparent", organizer: { self: false, email: "sam@x.test" } } });
    fallbackClassify(db, A, loadEvents(db, A));
    for (const id of [cancelled, holiday, hold]) expect(cls(db, id)?.class, id).toBe("noise");
  });
});

describe("AC-4.2 confidence rule", () => {
  it("AC-4.2 essential at 0.5 stays essential with one Assumed-fixed note and no question, even on rerun", () => {
    const db = fresh();
    seedWeek(db, A);
    const out = { ...EXTRACTION, events: [{ event_id: "ev-meeting", class: "essential" as const, reason: "maybe", confidence: 0.5 }] };
    applyExtraction(db, A, out, loadEvents(db, A));
    applyExtraction(db, A, out, loadEvents(db, A));
    expect(cls(db, "ev-meeting")?.class).toBe("essential");
    expect(db.prepare("SELECT note FROM plan_notes WHERE user_id=? AND ref='event:ev-meeting'").all(A)).toEqual([{ note: "Assumed fixed: maybe" }]);
    expect(listQuestions(db, A, "open")).toHaveLength(0);
  });
  it("AC-4.2 essential at 0.6 or 0.65 stays essential with no confirm question; high confidence too", () => {
    const db = fresh();
    seedWeek(db, A);
    const out = {
      ...EXTRACTION,
      events: [
        { event_id: "ev-meeting", class: "essential" as const, reason: "borderline", confidence: 0.6 },
        { event_id: "ev-class", class: "essential" as const, reason: "likely", confidence: 0.65 },
        { event_id: "ev-exam", class: "essential" as const, reason: "sure", confidence: 0.98 },
      ],
    };
    applyExtraction(db, A, out, loadEvents(db, A));
    for (const id of ["ev-meeting", "ev-class", "ev-exam"]) {
      expect(cls(db, id)?.class, id).toBe("essential");
      expect(listQuestions(db, A, "open").filter((q) => q.ref_id === id), id).toHaveLength(0);
    }
  });
  it("AC-4.2 a fixed commitment inferred from an email stays essential with a note and no question", () => {
    const db = fresh();
    addAccount(db, A);
    const id = addEvent(db, A, { key: "inferred", title: "Dentist (from email)", start: "2026-02-11T15:00:00Z", source: "email" });
    const out = { ...EXTRACTION, events: [{ event_id: id, class: "essential" as const, reason: "email says 10:00 appointment", confidence: 0.9 }] };
    applyExtraction(db, A, out, loadEvents(db, A));
    expect(cls(db, id)?.class).toBe("essential");
    expect(listQuestions(db, A, "open")).toHaveLength(0);
  });
  it("AC-4.2 extractor questions are discarded", () => {
    const db = fresh();
    seedWeek(db, A);
    const out = { ...EXTRACTION, questions: [{ kind: "event", ref_type: "event", ref_id: "ev-office", prompt: "Do you need office hours?" }] };
    applyExtraction(db, A, out, loadEvents(db, A));
    expect(listQuestions(db, A, "open")).toHaveLength(0);
  });
});

describe("AC-4.3 incremental extraction and rules", () => {
  it("AC-4.3 new events are selected; once triaged they are not selected again", () => {
    const db = fresh();
    seedWeek(db, A);
    const first = selectForExtraction(db, A);
    expect(first).toHaveLength(12);
    applyExtraction(db, A, EXTRACTION, first);
    expect(selectForExtraction(db, A)).toHaveLength(0);
  });
  it("AC-4.3 an answered event is re-selected only when time/title/status changed", () => {
    const db = fresh();
    seedWeek(db, A);
    applyExtraction(db, A, EXTRACTION, loadEvents(db, A));
    markAnswered(db, A, "ev-office", "essential");
    expect(selectForExtraction(db, A)).toHaveLength(0);
    db.prepare("UPDATE events SET location='Room 9' WHERE id='ev-office'").run();
    expect(selectForExtraction(db, A).map((e) => e.id)).toEqual(expect.not.arrayContaining(["ev-office"]));
    db.prepare(`UPDATE events SET "start"='2026-02-05T16:00:00Z', "end"='2026-02-05T17:00:00Z' WHERE id='ev-office'`).run();
    expect(selectForExtraction(db, A).map((e) => e.id)).toEqual(["ev-office"]);
  });
  it("AC-4.3 an answered event is re-selected when its title or status changes", () => {
    const db = fresh();
    seedWeek(db, A);
    applyExtraction(db, A, EXTRACTION, loadEvents(db, A));
    markAnswered(db, A, "ev-office", "essential");
    markAnswered(db, A, "ev-exam", "essential");
    db.prepare("UPDATE events SET title='Office hours (moved to Zoom)' WHERE id='ev-office'").run();
    db.prepare("UPDATE events SET raw=? WHERE id='ev-exam'").run(JSON.stringify({ status: "cancelled", organizer: { self: false } }));
    expect(selectForExtraction(db, A).map((e) => e.id).sort()).toEqual(["ev-exam", "ev-office"]);
  });
  it("AC-4.3 an unanswered triaged event is re-selected when its location or calendar changes", () => {
    const db = fresh();
    seedWeek(db, A);
    applyExtraction(db, A, EXTRACTION, loadEvents(db, A));
    expect(selectForExtraction(db, A)).toHaveLength(0);
    db.prepare("UPDATE events SET location='Room 9' WHERE id='ev-club'").run();
    db.prepare("UPDATE events SET calendar_id='cal-work-u-a' WHERE id='ev-meeting'").run();
    expect(selectForExtraction(db, A).map((e) => e.id).sort()).toEqual(["ev-club", "ev-meeting"]);
  });
  it("AC-4.3 the default cap is 150 events", () => {
    const db = fresh();
    addAccount(db, A);
    for (let i = 0; i < 160; i++) addEvent(db, A, { key: `bulk${String(i).padStart(3, "0")}`, title: `Bulk ${i}`, start: "2026-02-03T10:00:00Z" });
    expect(selectForExtraction(db, A)).toHaveLength(150);
  });
  it("AC-4.3 selection is capped by maxEvents and is per user", () => {
    const db = fresh();
    seedWeek(db, A);
    expect(selectForExtraction(db, A, { maxEvents: 5 })).toHaveLength(5);
    expect(selectForExtraction(db, B)).toHaveLength(0);
  });
  it("AC-4.3 events matching a triage rule are classified by the rule and skip the LLM", () => {
    const db = fresh();
    seedWeek(db, A);
    addRule(db, A, { calendarId: "cal-main-u-a", titleNorm: "Office Hours", class: "noise", origin: "answer" });
    const { matched, remaining } = applyRules(db, A, loadEvents(db, A));
    expect(matched.map((e) => e.id)).toEqual(["ev-office"]);
    expect(remaining.map((e) => e.id)).not.toContain("ev-office");
    expect(remaining).toHaveLength(11);
    expect(cls(db, "ev-office")?.class).toBe("noise");
    expect(selectForExtraction(db, A).map((e) => e.id)).not.toContain("ev-office");
    expect(selectForExtraction(db, A)).toHaveLength(11);
  });
});

describe("AC-4.6 profile influences triage", () => {
  it("AC-4.6 profile job 'barista at X' makes 'X shift' essential in fallback; without it, assumed fixed", () => {
    const db = fresh();
    addAccount(db, A);
    const id = addEvent(db, A, { key: "xshift", title: "Bean Co shift", start: "2026-02-03T13:00:00Z", raw: { status: "confirmed", organizer: { self: false } } });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(cls(db, id)?.class).toBe("essential");
    expect(cls(db, id)?.reason).not.toMatch(/job|shift|profile/i);
    db.prepare("DELETE FROM event_triage").run();
    setProfile(db, A, { job: "barista at Bean Co" });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(cls(db, id)?.class).toBe("essential");
    expect(cls(db, id)?.reason).toMatch(/job|shift|profile/i);
  });
  it("AC-4.6 the extractor context carries profile, priorities, rules, memories, periods, ratios, emails, assignments", () => {
    const db = fresh();
    const acc = addAccount(db, A);
    addEvent(db, A, { key: "xshift", title: "Bean Co shift", start: "2026-02-03T13:00:00Z" });
    setProfile(db, A, { job: "barista at Bean Co" });
    addPriority(db, A, { name: "Finals", area: "school", weight: 5, rank: 1 });
    addRule(db, A, { titleNorm: "office hours", class: "noise", origin: "user" });
    createMemory(db, A, { kind: "preference", content: "No meetings before 9" });
    db.prepare("INSERT INTO academic_periods(id,user_id,kind,title,\"start\",\"end\") VALUES('p1',?,'finals','Finals','2026-02-09','2026-02-14')").run(A);
    addEmail(db, A, acc, { key: "e1", sender: "prof@uni.test", subject: "Essay", snippet: "snip-1", extracted: [{ kind: "deadline", title: "Essay", date: "2026-02-09T23:59:00Z", confidence: 0.9 }] });
    const a1 = addEvent(db, A, { key: "as1", title: "ENGL Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    addEvent(db, A, { key: "as2", title: "HIST Paper", start: "2026-02-07T23:59:00Z", kind: "assignment" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: a1, title: "ENGL Essay 2" });
    const t = upsertSourceTodo(db, A, { source: "manual", sourceRef: null, title: "x" });
    for (const n of [1, 2, 3]) logTask(db, A, t, "essay", 60, 90 + n);
    const ctx = buildExtractorContext(db, A, NOW);
    expect(ctx.events.map((e) => e.id)).toContain("ev-xshift");
    expect(JSON.stringify(ctx.profile)).toContain("barista at Bean Co");
    expect(ctx.priorities).toHaveLength(1);
    expect(ctx.rules).toHaveLength(1);
    expect(JSON.stringify(ctx.memories)).toContain("No meetings before 9");
    expect(ctx.periods).toHaveLength(1);
    expect(JSON.stringify(ctx.emails)).toContain("snip-1");
    expect(JSON.stringify(ctx.emails)).toContain("Essay");
    expect(ctx.assignments.map((e) => e.id)).toEqual(["ev-as2"]);
    expect(Object.keys(ctx.ratios)).toContain("essay");
  });
  it("AC-4.6 context caps emails at 100, excludes proposed memories and other users' data", () => {
    const db = fresh();
    const acc = addAccount(db, A);
    for (let i = 0; i < 120; i++) addEmail(db, A, acc, { key: `m${i}`, sender: "a@b.test", subject: `s${i}`, received: `2026-01-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00Z` });
    createMemory(db, A, { kind: "preference", content: "active one" });
    db.prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES('m-p',?,'preference','proposed one','agent','proposed')").run(A);
    setProfile(db, B, { job: "secret job" });
    const ctx = buildExtractorContext(db, A, NOW);
    expect(ctx.emails).toHaveLength(100);
    expect(JSON.stringify(ctx.memories)).toContain("active one");
    expect(JSON.stringify(ctx.memories)).not.toContain("proposed one");
    expect(JSON.stringify(ctx.profile)).not.toContain("secret job");
  });
});
