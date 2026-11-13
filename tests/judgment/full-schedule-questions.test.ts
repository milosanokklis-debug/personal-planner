process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyExtraction, buildExtractorContext, type EventRow } from "@/lib/triage";
import { createQuestion, listQuestions } from "@/lib/triage/questions";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

const db = () => getDb();
const U = "ufs";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

beforeEach(() => {
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});

describe("full-schedule questions", () => {
  it("AC-2.1 expired open question on a past event is not listed and is dismissed in DB", () => {
    const id = addEvent(db(), U, { key: "past", title: "Old social", start: iso(-DAY - HOUR), end: iso(-DAY) });
    const q = { id: "q-old" };
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('q-old',?,'event','event',?,'Need this?')").run(U, id);
    const futId = addEvent(db(), U, { key: "fut", title: "Upcoming", start: iso(DAY), end: iso(DAY + HOUR) });
    const fq = createQuestion(db(), U, { kind: "event", refType: "event", refId: futId, prompt: "Going?" })!;
    const open = listQuestions(db(), U, "open");
    expect(open.map((x) => x.id)).not.toContain(q.id);
    expect(open.map((x) => x.id)).toContain(fq.id);
    const fr = db().prepare("SELECT status FROM questions WHERE id=?").get(fq.id) as { status: string };
    expect(fr.status).toBe("open");
    const r = db().prepare("SELECT status, answer FROM questions WHERE id=?").get(q.id) as { status: string; answer: string };
    expect(r.status).toBe("dismissed");
    expect(r.answer).toBe("expired");
  });

  it("AC-2.2 applyExtraction stores only the question about the future event", () => {
    const past = addEvent(db(), U, { key: "p", title: "Past thing", start: iso(-2 * DAY), end: iso(-2 * DAY + HOUR) });
    const fut = addEvent(db(), U, { key: "f", title: "Future thing", start: iso(2 * DAY), end: iso(2 * DAY + HOUR) });
    const q = (ref_id: string) => ({ kind: "event", ref_type: "event", ref_id, prompt: `About ${ref_id}?` });
    applyExtraction(db(), U, { events: [], tasks: [], profile_suggestions: [], questions: [q(past), q(fut)] }, loadEvents(db(), U));
    const refs = (db().prepare("SELECT ref_id FROM questions WHERE user_id=?").all(U) as { ref_id: string }[]).map((r) => r.ref_id);
    expect(refs).toEqual([fut]);
  });

  it("AC-2.3 context holds all 5 future events and no past event among 200 past", () => {
    for (let i = 0; i < 200; i++) addEvent(db(), U, { key: `old${i}`, title: `Old ${i}`, start: iso(-(i + 2) * DAY), end: iso(-(i + 2) * DAY + HOUR) });
    for (let i = 0; i < 5; i++) addEvent(db(), U, { key: `new${i}`, title: `New ${i}`, start: iso((i + 1) * DAY), end: iso((i + 1) * DAY + HOUR) });
    const ids = buildExtractorContext(db(), U, iso(0)).events.map((e: EventRow) => e.id);
    for (let i = 0; i < 5; i++) expect(ids).toContain(`ev-new${i}`);
    expect(ids.filter((id) => id.startsWith("ev-old"))).toEqual([]);
  });

  it("AC-2.4 context includes goals and todos with the needed fields", () => {
    db().prepare("INSERT INTO goals(id,user_id,kind,title,frequency,preferred_times,deadline) VALUES('g1',?,'gym','Lift','3x/week','mornings','2026-12-01')").run(U);
    db().prepare("INSERT INTO todos(id,user_id,title,due_at,estimate_min) VALUES('t1',?,'Write essay','2026-12-02T10:00:00Z',90)").run(U);
    db().prepare("INSERT INTO todos(id,user_id,title,done_at) VALUES('t2',?,'Finished chore',?)").run(U, iso(-HOUR));
    const ctx = buildExtractorContext(db(), U, iso(0)) as unknown as Record<string, Record<string, unknown>[]>;
    const g = ctx.goals?.find((x) => x.title === "Lift");
    expect(g).toMatchObject({ deadline: "2026-12-01", frequency: "3x/week", preferred_times: "mornings" });
    expect(g?.type ?? g?.kind).toBe("gym");
    expect(ctx.todos?.find((x) => x.title === "Write essay")).toMatchObject({ due_at: "2026-12-02T10:00:00Z", estimate_min: 90 });
    expect(ctx.todos?.find((x) => x.title === "Finished chore")).toBeUndefined();
  });
});
