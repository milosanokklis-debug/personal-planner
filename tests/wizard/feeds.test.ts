// Interface pinned here (implementer follows it):
//  migration src/lib/db/migrations/wizard-0002-todo-kind.sql: ALTER TABLE todos ADD COLUMN block_kind TEXT
//  module    src/lib/wizard/feeds.ts exports  scanFeeds(db: Db, userId: string): void   (sync, no network)
//    task_blocks.sources = JSON array of objects {type:"gmail"|"canvas"|"ics"|"calendar", linked_account_id?, calendar_id?};
//    the wizard "tasks" step (src/lib/wizard/index.ts) must persist those objects (today it stringifies, max 40 chars) and reject non-objects.
//    A feed matches events by external_id prefix "<linked_account_id>:" (canvas: events.source='canvas'; ics: source='ics', both calendar_id NULL);
//    type "calendar" matches events.calendar_id = calendar_id (Google).
//      gmail    -> email_items of that account      -> todo source='email',  source_ref = email id (regex path creates it when missing)
//      canvas   -> canvas events of that account    -> existing todo source='canvas', source_ref = events.id; scanFeeds only tags it
//      ics/calendar -> matching events              -> scanFeeds CREATES todo source='agent', source_ref = 'event:<events.id>', title = event title
//    sets todos.block_kind = block.kind for those todos only. run.ts calls scanFeeds after sync, before plan (cron and manual).
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";
import { runPlanner } from "@/lib/planner";
import { saveStep } from "@/lib/wizard";
import { EMPTY, useFakeCli } from "../fixtures/judgment/fake-run";
import { addAccount, addEmail, addUser, emailTask, seedWizardDone } from "../fixtures/judgment/week";

type Db = ReturnType<typeof openDb>;
const U = "u1";
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; vi.restoreAllMocks(); vi.useRealTimers(); });

const scan = async (db: Db) => {
  const m = (await import("@/lib/wizard/feeds").catch(() => ({}))) as { scanFeeds?: (d: Db, u: string) => void };
  expect(typeof m.scanFeeds, "src/lib/wizard/feeds.ts must export scanFeeds").toBe("function");
  m.scanFeeds!(db, U);
};
const block = (db: Db, kind: string, sources: unknown[]) =>
  db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(`tb-${kind}`, U, kind, kind, "[0,1,2,3,4,5,6]", 0, 1440, 90, JSON.stringify(sources));
const todo = (db: Db, id: string, source: string, ref: string, title = id) =>
  db.prepare("INSERT INTO todos(id,user_id,title,source,source_ref) VALUES(?,?,?,?,?)").run(id, U, title, source, ref);
const ev = (db: Db, id: string, cal: string | null, source: string, ext = id) =>
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end") VALUES(?,?,?,?,?,?,?,?)`)
    .run(id, U, source, ext, cal, id, "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z");
const row = (db: Db, ref: string) => db.prepare("SELECT source, source_ref, title, block_kind FROM todos WHERE source_ref=?").get(ref) as { source: string; source_ref: string; title: string; block_kind: string | null } | undefined;
const kindOf = (db: Db, id: string) => (db.prepare("SELECT block_kind FROM todos WHERE id=?").get(id) as { block_kind?: string | null } | undefined)?.block_kind ?? null;
const localMin = (iso: string) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(iso));
  return Number(p.find((x) => x.type === "hour")!.value) * 60 + Number(p.find((x) => x.type === "minute")!.value);
};
/** Two kinds with disjoint windows: school 0-600, work 780-1440 (New York local); the gmail account picks the kind. */
function plannerSetup(kind: "school" | "work") {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
  const { db, gmailA } = setup(); seedWizardDone(db, U);
  db.prepare("DELETE FROM task_blocks").run();
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), U, "America/New_York", "{}");
  const ins = db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)");
  ins.run("tb-s", U, "school", "school", "[0,1,2,3,4,5,6]", 0, 600, 90, JSON.stringify(kind === "school" ? [{ type: "gmail", linked_account_id: gmailA }] : []));
  ins.run("tb-w", U, "work", "work", "[0,1,2,3,4,5,6]", 780, 1440, 90, JSON.stringify(kind === "work" ? [{ type: "gmail", linked_account_id: gmailA }] : []));
  return { db, gmailA };
}
const planned = (db: Db) => (db.prepare("SELECT \"start\", items FROM planned_sessions WHERE user_id=? AND items IS NOT NULL").all(U) as { start: string; items: string }[])
  .flatMap((r) => (JSON.parse(r.items) as { title: string }[]).map((i) => ({ title: i.title, start: r.start })));
const runNow = (db: Db) => runPlanner({ id: U, email: "u1@x.test" }, { runId: randomUUID(), trigger: "manual" as const, now: new Date(), db });
function setup() {
  const db = openDb(":memory:"); migrate(db); addUser(db, U);
  const gmailA = addAccount(db, U, "a@gmail.test");
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run("acc-b", U, "google", "acc-b", "b@gmail.test");
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,meta,status) VALUES(?,?,?,?,?,?)").run("acc-canvas", U, "canvas", "acc-canvas", "{}", "active");
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,meta,status) VALUES(?,?,?,?,?,?)").run("acc-ics", U, "ics", "acc-ics", "{}", "active");
  return { db, gmailA };
}

describe("AC-4.1 per-kind feed scan", () => {
  it("AC-4.1 gmail: only the chosen account's mail attaches to the kind", async () => {
    const { db, gmailA } = setup();
    addEmail(db, U, gmailA, { key: "a1", sender: "p@uni.test", subject: "x", snippet: "x" });
    db.prepare("INSERT INTO email_items(id,user_id,linked_account_id,message_id,sender,subject) VALUES('em-b1',?,?,?,?,?)").run(U, "acc-b", "em-b1", "q@x.test", "x");
    todo(db, "t-a", "email", "em-a1"); todo(db, "t-b", "email", "em-b1");
    block(db, "school", [{ type: "gmail", linked_account_id: gmailA }]);
    block(db, "work", [{ type: "gmail", linked_account_id: "acc-b" }]);
    await scan(db);
    expect(kindOf(db, "t-a")).toBe("school");
    expect(kindOf(db, "t-b")).toBe("work");
  });
  it("AC-4.1 canvas by account: a canvas to-do (event has no calendar row) is tagged", async () => {
    const { db } = setup();
    ev(db, "ev-canvas", null, "canvas", "acc-canvas:assignment:1"); todo(db, "t-canvas", "canvas", "ev-canvas");
    ev(db, "ev-canvas2", null, "canvas", "acc-other:assignment:2"); todo(db, "t-canvas2", "canvas", "ev-canvas2");
    block(db, "school", [{ type: "canvas", linked_account_id: "acc-canvas" }]);
    await scan(db);
    expect(kindOf(db, "t-canvas")).toBe("school");
    expect(kindOf(db, "t-canvas2")).toBeNull();
  });
  it("AC-4.1 ics and calendar events become to-dos (source agent, ref event:<id>) with the kind", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
    const { db } = setup();
    ev(db, "ev-ics", null, "ics", "acc-ics:uid-1");
    ev(db, "ev-main", "cal-main-" + U, "google");
    block(db, "school", [{ type: "calendar", calendar_id: "cal-main-" + U }]);
    block(db, "work", [{ type: "ics", linked_account_id: "acc-ics" }]);
    ev(db, "ev-ics2", null, "ics", "acc-other:uid-2");
    await scan(db); await scan(db);
    expect(row(db, "event:ev-ics2")).toBeUndefined();
    expect(row(db, "event:ev-ics")).toEqual({ source: "agent", source_ref: "event:ev-ics", title: "ev-ics", block_kind: "work" });
    expect(row(db, "event:ev-main")).toEqual({ source: "agent", source_ref: "event:ev-main", title: "ev-main", block_kind: "school" });
    expect(db.prepare("SELECT COUNT(*) n FROM todos WHERE user_id=?").get(U)).toEqual({ n: 2 });
  });
  it("AC-4.1 the real wizard tasks step persists object sources that scanFeeds understands", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
    const { db, gmailA } = setup();
    ev(db, "ev-ics", null, "ics", "acc-ics:uid-1");
    ev(db, "ev-main", "cal-main-" + U, "google");
    const sources = [{ type: "ics", linked_account_id: "acc-ics" }, { type: "calendar", calendar_id: "cal-main-" + U }, { type: "gmail", linked_account_id: gmailA }];
    expect(() => saveStep(db, U, "tasks", { blocks: [{ kind: "work", label: "Work", days: [0, 1, 2, 3, 4], startMin: 780, endMin: 1440, sources }] })).not.toThrow();
    expect(JSON.parse((db.prepare("SELECT sources FROM task_blocks WHERE user_id=?").get(U) as { sources: string }).sources)).toEqual(sources);
    await scan(db);
    expect([row(db, "event:ev-ics")?.block_kind, row(db, "event:ev-main")?.block_kind]).toEqual(["work", "work"]);
  });
  it("AC-2.2 saveStep rejects non-object sources", () => {
    const { db } = setup();
    expect(() => saveStep(db, U, "tasks", { blocks: [{ kind: "work", label: "Work", days: [1], startMin: 780, endMin: 1440, sources: ["canvas"] }] })).toThrow();
  });
  it("AC-4.1 a feed no kind chose makes no to-do and no kind; a kindless to-do is in no planned block", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
    useFakeCli(EMPTY);
    const { db, gmailA } = setup(); seedWizardDone(db, U);
    db.prepare("DELETE FROM task_blocks").run();
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), U, "America/New_York", "{}");
    ev(db, "ev-main", "cal-main-" + U, "google"); ev(db, "ev-stray", "cal-work-" + U, "google");
    block(db, "school", [{ type: "calendar", calendar_id: "cal-main-" + U }]);
    block(db, "work", [{ type: "gmail", linked_account_id: gmailA }]);
    await scan(db);
    expect(row(db, "event:ev-main")?.block_kind).toBe("school");
    expect(row(db, "event:ev-stray")).toBeUndefined();
    todo(db, "t-stray", "manual", "-", "Stray chore");
    db.prepare("UPDATE todos SET estimate_min=30, due_at='2026-02-06T17:00:00Z' WHERE id='t-stray'").run();
    db.prepare("UPDATE todos SET estimate_min=30, due_at='2026-02-06T17:00:00Z' WHERE source_ref='event:ev-main'").run();
    const res = await runNow(db);
    expect(res.status).not.toBe("error");
    const items = (db.prepare("SELECT items FROM planned_sessions WHERE user_id=? AND items IS NOT NULL").all(U) as { items: string }[]).flatMap((r) => (JSON.parse(r.items) as { title: string }[]).map((i) => i.title));
    expect(items).toContain("ev-main");
    expect(items).not.toContain("Stray chore");
  });
});

describe("AC-4.3 scan runs in the scheduler run path before planning", () => {
  it.each(["cron", "manual"] as const)("AC-4.3 %s run: sync -> scan -> plan, one to-do already tagged at plan time", async (trigger) => {
    const { db, gmailA } = setup(); seedWizardDone(db, U);
    block(db, "school", [{ type: "gmail", linked_account_id: gmailA }]);
    const order: string[] = []; let atPlan: unknown[] = [];
    await runForUser({ id: U, email: "u1@x.test" }, trigger, {
      db,
      runSync: async () => {
        order.push("sync");
        addEmail(db, U, gmailA, { key: "r1", sender: "prof@uni.test", subject: "Essay", snippet: "Essay due Feb 9",
          extracted: [{ kind: "deadline", title: "Essay", date: "2026-02-09T23:59:00Z", confidence: 0.9 }] });
        return { status: "ok" };
      },
      runPlanner: async () => {
        atPlan = db.prepare("SELECT title, block_kind FROM todos WHERE user_id=?").all(U);
        if ((atPlan as { block_kind: string | null }[]).every((r) => r.block_kind === "school") && atPlan.length) order.push("scan");
        order.push("plan");
        return { status: "ok" };
      },
    });
    expect(order).toEqual(["sync", "scan", "plan"]);
    expect(atPlan).toEqual([{ title: "Essay", block_kind: "school" }]);
  });
});

describe("AC-4.4 offline regex path", () => {
  it("AC-4.4 no API key and no CLI: runPlanner still creates, tags and places the regex to-do", async () => {
    const { db } = plannerSetup("work");
    delete process.env.ANTHROPIC_API_KEY; process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
    const gmailA = (db.prepare("SELECT id FROM linked_accounts WHERE account_email='a@gmail.test'").get() as { id: string }).id;
    addEmail(db, U, gmailA, { key: "o1", sender: "prof@uni.test", subject: "Essay", snippet: "Essay due Feb 9",
      extracted: [{ kind: "deadline", title: "Essay draft", date: "2026-02-09T23:59:00Z", confidence: 0.9 }] });
    await runNow(db);
    expect((db.prepare("SELECT * FROM todos WHERE user_id=?").all(U) as { title: string; block_kind?: string }[]).map((t) => ({ title: t.title, block_kind: t.block_kind }))).toEqual([{ title: "Essay draft", block_kind: "work" }]);
    const at = planned(db).find((p) => p.title === "Essay draft");
    expect(at, "Essay draft not placed").toBeDefined();
    expect(localMin(at!.start)).toBeGreaterThanOrEqual(780);
  });
});

describe("AC-4.1 to-dos the extractor creates inside runPlanner are tagged and placed", () => {
  it("AC-4.1 a CLI-extracted task from the chosen account lands in that kind's window", async () => {
    const { db, gmailA } = plannerSetup("work");
    useFakeCli({ ...EMPTY, tasks: [emailTask("em-x1", "Chosen task", "2026-02-06T17:00:00Z", 2)] });
    addEmail(db, U, gmailA, { key: "x1", sender: "boss@work.test", subject: "Please do this", snippet: "Please do this by Friday." });
    await scan(db);
    await runNow(db);
    expect(kindOf(db, (db.prepare("SELECT id FROM todos WHERE title='Chosen task'").get() as { id: string } | undefined)?.id ?? "")).toBe("work");
    const at = planned(db).find((p) => p.title === "Chosen task");
    expect(at, "Chosen task not placed").toBeDefined();
    expect(localMin(at!.start)).toBeGreaterThanOrEqual(780);
  });
});

describe("event feed to-dos follow their events", () => {
  const setupIcs = () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
    const { db } = setup();
    block(db, "work", [{ type: "ics", linked_account_id: "acc-ics" }]);
    ev(db, "e1", null, "ics", "acc-ics:e1");
    return db;
  };
  const due = (db: Db) => (db.prepare("SELECT due_at, title FROM todos WHERE source_ref='event:e1'").get() as { due_at: string; title: string } | undefined);
  it("a moved event updates the to-do", () => {
    const db = setupIcs(); void scan(db);
    return scan(db).then(() => {
      db.prepare(`UPDATE events SET "start"='2026-02-06T10:00:00Z', "end"='2026-02-06T11:00:00Z' WHERE id='e1'`).run();
      return scan(db);
    }).then(() => expect(due(db)).toEqual({ due_at: "2026-02-06T10:00:00Z", title: "e1" }));
  });
  it("a cancelled or removed event drops its undone to-do, keeps done and manual ones", async () => {
    const db = setupIcs(); await scan(db);
    ev(db, "e2", null, "ics", "acc-ics:e2"); await scan(db);
    db.prepare("UPDATE todos SET done_at='2026-02-01T00:00:00Z' WHERE source_ref='event:e2'").run();
    todo(db, "m1", "manual", "event:zzz");
    db.prepare(`UPDATE events SET raw='{"status":"cancelled"}' WHERE id='e1'`).run();
    db.prepare("DELETE FROM events WHERE id='e2'").run();
    await scan(db);
    expect(row(db, "event:e1")).toBeUndefined();
    expect(row(db, "event:e2")).toBeTruthy();
    expect(db.prepare("SELECT id FROM todos WHERE id='m1'").get()).toBeTruthy();
  });
});
