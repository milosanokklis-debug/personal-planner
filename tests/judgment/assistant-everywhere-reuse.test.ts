process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import * as qs from "@/lib/triage/questions";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

const db = () => getDb();
const U = "ure";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
type Row = { id: string; status: string; answer: string | null; answer_text: string | null };
const row = (id: string) => db().prepare("SELECT id,status,answer,answer_text FROM questions WHERE id=?").get(id) as Row;
const ev = (key: string, title: string, days: number) => addEvent(db(), U, { key, title, start: iso(days * DAY), end: iso(days * DAY + HOUR) });
const ask = (refId: string, prompt = "Is it required?") => qs.createQuestion(db(), U, { kind: "event", refType: "event", refId, prompt })!;
function answered(refId: string, answer: "required" | "skip", prompt = "Is it required?") {
  const q = ask(refId, prompt);
  applyQuestionAnswer(db(), U, q, q.id, answer, "I never go", { saveMemory: false });
  return q;
}
const openIds = () => qs.listQuestions(db(), U, "open").map((x) => x.id);

beforeEach(() => {
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});

describe("answer reuse", () => {
  it("AC-1.1 new question for same-titled event is stored answered with the earlier answer", () => {
    answered(ev("a", "Team standup", 1), "skip", "Is Team standup required?");
    const b = ev("b", "Team  Standup", 2);
    const q = ask(b, "Is Team standup required?");
    expect(q.status).toBe("answered");
    const r = row(q.id);
    expect(r).toMatchObject({ status: "answered", answer: "skip", answer_text: null });
    expect(openIds()).not.toContain(q.id);
    expect(getTriage(db(), U, b)?.class).toBe("noise");
  });

  it("AC-1.2 differently titled event stays open", () => {
    answered(ev("d", "Dentist", 1), "required");
    const q = ask(ev("g", "Gym session", 2));
    expect(row(q.id).status).toBe("open");
    expect(openIds()).toContain(q.id);
  });

  const next = (qs as unknown as { nextQuestion: (d: unknown, u: string) => { id: string } | undefined }).nextQuestion;

  it("AC-1.3 nextQuestion returns only the oldest open question (by creation, not event start), then the next, then undefined", () => {
    const first = ask(ev("n1", "Alpha", 5), "Alpha?");
    const second = ask(ev("n2", "Beta", 1), "Beta?");
    expect(typeof next).toBe("function");
    expect(next(db(), U)?.id).toBe(first.id);
    qs.answerQuestion(db(), U, first.id, "required");
    expect(next(db(), U)?.id).toBe(second.id);
    qs.answerQuestion(db(), U, second.id, "required");
    expect(next(db(), U)).toBeUndefined();
  });

  it("AC-1.3 nextQuestion runs the reuse sweep and skips an open question covered by an earlier answer", () => {
    answered(ev("r1", "Seminar", 1), "skip");
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('q-cov',?,'event','event',?,'Is Seminar required?')").run(U, ev("r2", "Seminar", 3));
    const uncovered = ask(ev("r3", "Workshop", 4), "Is Workshop required?");
    expect(typeof next).toBe("function");
    expect(next(db(), U)?.id).toBe(uncovered.id);
    expect(row("q-cov")).toMatchObject({ status: "answered", answer: "skip" });
  });

  it("AC-1.4 listQuestions(open) sweeps an already-open matching question, creating no memory", () => {
    answered(ev("s1", "Seminar", 1), "skip");
    const later = ev("s2", "Seminar", 3);
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('q-open',?,'event','event',?,'Is Seminar required?')").run(U, later);
    const before = (db().prepare("SELECT count(*) n FROM memories").get() as { n: number }).n;
    expect(openIds()).not.toContain("q-open");
    expect(row("q-open")).toMatchObject({ status: "answered", answer: "skip", answer_text: null });
    expect(qs.countOpenQuestions(db(), U)).toBe(0);
    expect((db().prepare("SELECT count(*) n FROM memories").get() as { n: number }).n).toBe(before);
  });

  it("AC-1.5 dismissed or expired same-title question is never reused", () => {
    const old = ev("x1", "Book club", 1);
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,status,answer) VALUES('q-d',?,'event','event',?,'Book club?','dismissed','skip')").run(U, old);
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,status,answer) VALUES('q-e',?,'event','event',?,'Book club?','dismissed','expired')").run(U, old);
    const q = ask(ev("x2", "Book club", 2), "Book club?");
    expect(row(q.id).status).toBe("open");
    expect(openIds()).toContain(q.id);
  });
});
