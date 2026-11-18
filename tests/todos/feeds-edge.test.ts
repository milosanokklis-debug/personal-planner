import { afterEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { scanFeeds } from "@/lib/wizard/feeds";
import { addUser } from "../fixtures/judgment/week";

const U = "u1";
afterEach(() => vi.useRealTimers());
function setup() {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z"));
  const db = openDb(":memory:"); migrate(db); addUser(db, U);
  return db;
}
const block = (db: ReturnType<typeof setup>, kind: string, sources: unknown[]) =>
  db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(`tb-${kind}`, U, kind, kind, "[0,1,2,3,4,5,6]", 0, 1440, 90, JSON.stringify(sources));
const ev = (db: ReturnType<typeof setup>, id: string, start: string, end: string, raw: string | null = null) =>
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(id, U, "ics", `acc:${id}`, null, id, start, end, raw);
const todos = (db: ReturnType<typeof setup>) => db.prepare("SELECT source_ref, title, block_kind FROM todos WHERE user_id=? ORDER BY source_ref").all(U);

describe("feed scan edge cases", () => {
  it("a feed in two kinds: the first kind wins", () => {
    const db = setup();
    ev(db, "e1", "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z");
    block(db, "school", [{ type: "ics", linked_account_id: "acc" }]);
    block(db, "work", [{ type: "ics", linked_account_id: "acc" }]);
    scanFeeds(db, U);
    expect(todos(db)).toEqual([{ source_ref: "event:e1", title: "e1", block_kind: "school" }]);
  });
  it("a tag is cleared when its feed is removed", () => {
    const db = setup();
    ev(db, "e1", "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z");
    block(db, "school", [{ type: "ics", linked_account_id: "acc" }]);
    scanFeeds(db, U);
    db.prepare("UPDATE task_blocks SET sources='[]'").run();
    scanFeeds(db, U);
    expect(todos(db)).toEqual([{ source_ref: "event:e1", title: "e1", block_kind: null }]);
  });
  it("past and cancelled events create no to-do", () => {
    const db = setup();
    ev(db, "past", "2026-01-01T10:00:00Z", "2026-01-01T11:00:00Z");
    ev(db, "gone", "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z", JSON.stringify({ status: "cancelled" }));
    block(db, "school", [{ type: "ics", linked_account_id: "acc" }]);
    scanFeeds(db, U);
    expect(todos(db)).toEqual([]);
  });
  it("rescan is idempotent and keeps an edited title", () => {
    const db = setup();
    ev(db, "e1", "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z");
    block(db, "school", [{ type: "ics", linked_account_id: "acc" }]);
    scanFeeds(db, U);
    db.prepare("UPDATE todos SET title='Mine'").run();
    scanFeeds(db, U);
    expect(todos(db)).toEqual([{ source_ref: "event:e1", title: "Mine", block_kind: "school" }]);
  });
});
