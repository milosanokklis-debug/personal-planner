process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { applyExtraction } from "@/lib/triage";
import { listQuestions } from "@/lib/triage/questions";
import { POST } from "@/app/api/questions/[id]/route";
import { EXTRACTION, addAccount, addEvent, addUser, loadEvents, seedWeek } from "../fixtures/judgment/week";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

// Finish step: questions created by applyExtraction and by the reviewer path carry affected_dates (D11), so answering one
// replans only those local dates. Model calls and the Google writer are faked; triage, stores and the route are real.
const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null }, ext: vi.fn(), rev: vi.fn(), plan: vi.fn(), replan: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/agent/extractor", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/extractor")>()), runExtractor: (...a: unknown[]) => h.ext(...a) }));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));
vi.mock("@/lib/triage/replan", () => ({ scheduleReplan: (...a: unknown[]) => h.replan(...a) }));

const NOW = new Date("2026-02-02T09:00:00.000Z");
const ORIGIN = "https://planner.example.com";
const db = () => getDb();
type Row = Record<string, unknown>;
const all = (sql: string, ...a: unknown[]) => db().prepare(sql).all(...a) as Row[];
const dates = (q: { affected_dates?: unknown } | undefined): string[] => JSON.parse((q?.affected_dates as string | null) ?? "[]") as string[];
const qFor = (uid: string, refId: string) => listQuestions(db(), uid).find((q) => q.ref_id === refId) as (ReturnType<typeof listQuestions>[number] & { affected_dates: string | null }) | undefined;

let n = 0;
function user(tz?: string) {
  const id = `fin-${++n}`;
  addUser(db(), id);
  addAccount(db(), id);
  if (tz) db().prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), id, tz, "{}");
  return id;
}
function todo(uid: string, id: string, dueAt: string | null) {
  db().prepare("INSERT INTO todos(id,user_id,title,source,due_at) VALUES(?,?,?,?,?)").run(id, uid, `Todo ${id}`, "manual", dueAt);
}
function session(uid: string, id: string, start: string, todoId: string | null) {
  db().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",source,todo_id) VALUES(?,?,?,?,?,?,?)`)
    .run(id, uid, `S ${id}`, start, start.replace(/T(\d\d)/, (_m, hh: string) => `T${String(Number(hh) + 1).padStart(2, "0")}`), "deterministic", todoId);
}
const out = (qs: { kind: string; ref_type: string; ref_id: string; prompt: string }[]) => ({ ...EXTRACTION, events: [], questions: qs });

beforeEach(() => {
  migrate(db());
  h.user = null;
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EXTRACTION });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.replan.mockReset();
});

describe("FIN affected_dates on questions", () => {
  it("FIN-1a event question gets the event's local start date (tz from settings, not UTC)", () => {
    const uid = user("America/New_York");
    addEvent(db(), uid, { key: `${uid}-late`, title: "Late lab", start: "2026-02-05T02:00:00Z" }); // Feb 4 21:00 ET
    applyExtraction(db(), uid, out([{ kind: "event", ref_type: "event", ref_id: `ev-${uid}-late`, prompt: "Need it?" }]), loadEvents(db(), uid));
    expect(dates(qFor(uid, `ev-${uid}-late`))).toEqual(["2026-02-04"]);
  });

  it("FIN-1b event question without a timezone setting defaults to America/New_York", () => {
    const uid = user();
    addEvent(db(), uid, { key: `${uid}-e`, title: "Seminar", start: "2026-02-05T03:30:00Z" }); // Feb 4 22:30 ET
    applyExtraction(db(), uid, out([{ kind: "event", ref_type: "event", ref_id: `ev-${uid}-e`, prompt: "Need it?" }]), loadEvents(db(), uid));
    expect(dates(qFor(uid, `ev-${uid}-e`))).toEqual(["2026-02-04"]);
  });

  it("FIN-1c an ask-event confirmation question (doubtful essential) gets the event date", () => {
    const uid = user("America/New_York");
    addEvent(db(), uid, { key: `${uid}-ask`, title: "Mystery", start: "2026-02-05T15:00:00Z" });
    applyExtraction(db(), uid, { ...EXTRACTION, events: [{ event_id: `ev-${uid}-ask`, class: "essential", reason: "x", confidence: 0.3 }], questions: [] }, loadEvents(db(), uid));
    expect(dates(qFor(uid, `ev-${uid}-ask`))).toEqual(["2026-02-05"]);
  });

  it("FIN-2a task question gets the dates of its linked sessions plus the due date", () => {
    const uid = user("America/New_York");
    todo(uid, `${uid}-t`, "2026-02-06T23:59:00Z"); // Feb 6 ET
    session(uid, `${uid}-s1`, "2026-02-03T15:00:00Z", `${uid}-t`);
    session(uid, `${uid}-s2`, "2026-02-04T15:00:00Z", `${uid}-t`);
    session(uid, `${uid}-x`, "2026-02-05T15:00:00Z", null); // unrelated
    applyExtraction(db(), uid, out([{ kind: "estimate", ref_type: "task", ref_id: `${uid}-t`, prompt: "How long?" }]), []);
    expect(dates(qFor(uid, `${uid}-t`)).sort()).toEqual(["2026-02-03", "2026-02-04", "2026-02-06"]);
  });

  it("FIN-2b todo question with no sessions gets just the due date", () => {
    const uid = user("America/New_York");
    todo(uid, `${uid}-t`, "2026-02-06T23:59:00Z");
    applyExtraction(db(), uid, out([{ kind: "estimate", ref_type: "todo", ref_id: `${uid}-t`, prompt: "How long?" }]), []);
    expect(dates(qFor(uid, `${uid}-t`))).toEqual(["2026-02-06"]);
  });

  it("FIN-2c a question about nothing known keeps the all-days fallback (no dates)", () => {
    const uid = user("America/New_York");
    applyExtraction(db(), uid, out([{ kind: "other", ref_type: "other", ref_id: `${uid}-unknown`, prompt: "Hm?" }]), []);
    expect(qFor(uid, `${uid}-unknown`)).toBeDefined();
    expect(dates(qFor(uid, `${uid}-unknown`))).toEqual([]);
  });

  it("FIN-3a reviewer-path question about an event gets that event's date", async () => {
    const uid = user("America/New_York");
    const evId = `ev-${uid}-r`;
    addEvent(db(), uid, { key: `${uid}-r`, title: "Review me", start: "2026-02-04T15:00:00Z" });
    h.rev.mockResolvedValue({ ok: true, data: { warnings: [], questions: [{ kind: "event", ref_type: "event", ref_id: evId, prompt: "Keep this?" }] } });
    const r = await runPlanner({ id: uid, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db: db() });
    expect(r.status).toBe("ok");
    expect(dates(qFor(uid, evId))).toEqual(["2026-02-04"]);
  });

  it("FIN-3b reviewer-path question about a task gets its session and due dates", async () => {
    const uid = user("America/New_York");
    todo(uid, `${uid}-rt`, "2026-02-06T23:59:00Z");
    session(uid, `${uid}-rs`, "2026-02-05T15:00:00Z", `${uid}-rt`);
    h.rev.mockResolvedValue({ ok: true, data: { warnings: [], questions: [{ kind: "estimate", ref_type: "task", ref_id: `${uid}-rt`, prompt: "Right size?" }] } });
    await runPlanner({ id: uid, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db: db() });
    expect(dates(qFor(uid, `${uid}-rt`)).sort()).toEqual(["2026-02-05", "2026-02-06"]);
  });

  it("FIN-4a answering such a question replans exactly its dates via the route", async () => {
    const uid = user("America/New_York");
    h.user = { id: uid, email: "a@x.test", name: null, picture: null };
    addEvent(db(), uid, { key: `${uid}-a`, title: "Club", start: "2026-02-05T22:00:00Z" });
    applyExtraction(db(), uid, out([{ kind: "event", ref_type: "event", ref_id: `ev-${uid}-a`, prompt: "Go?" }]), loadEvents(db(), uid));
    const q = qFor(uid, `ev-${uid}-a`)!;
    const res = await POST(new Request(`${ORIGIN}/api/questions/${q.id}`, {
      method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ answer: "skip" }),
    }), { params: Promise.resolve({ id: q.id }) });
    expect(res.status).toBe(202);
    expect(h.replan).toHaveBeenCalledTimes(1);
    expect(h.replan.mock.calls[0][1]).toEqual(["2026-02-05"]);
  });

  it("FIN-4b after answering, the next planner run leaves sessions on other days untouched", async () => {
    const uid = user("America/New_York");
    db().prepare("DELETE FROM calendars WHERE user_id=?").run(uid);
    db().prepare("DELETE FROM linked_accounts WHERE user_id=?").run(uid);
    seedWeek(db(), uid);
    const first = await runPlanner({ id: uid, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db: db() });
    expect(first.status).toBe("ok");
    addEvent(db(), uid, { key: `${uid}-new`, title: "New seminar", start: "2026-02-05T20:00:00Z" }); // changes a planner input so the run is not skipped
    h.ext.mockResolvedValue({ ok: true, data: { ...EXTRACTION, questions: [{ kind: "event", ref_type: "event", ref_id: "ev-office", prompt: "Need Office hours?" }] } });
    const second = await runPlanner({ id: uid, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db: db() });
    expect(second.status).toBe("ok");
    const q = qFor(uid, "ev-office");
    expect(dates(q)).toEqual(["2026-02-05"]); // the planner never set them by hand
    const sessions = () => all('SELECT id,"start","end" FROM planned_sessions WHERE user_id=? ORDER BY "start", id', uid);
    const before = sessions();
    db().prepare("UPDATE questions SET status='answered', answer='skip', answered_at=? WHERE id=?").run(new Date(NOW.getTime() + 1000).toISOString(), q!.id);
    await runPlanner({ id: uid, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db: db() });
    const outside = (x: Row) => Date.parse(x.end as string) <= Date.parse("2026-02-05T05:00:00Z") || Date.parse(x.start as string) >= Date.parse("2026-02-06T05:00:00Z");
    expect(sessions().filter(outside)).toEqual(before.filter(outside));
  });
});
