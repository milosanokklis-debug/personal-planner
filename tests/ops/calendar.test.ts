process.env.DATABASE_PATH = ":memory:";
process.env.OPS_HUB_URL = "https://hub.test";
process.env.OPS_HUB_ACCESS_CLIENT_ID = "cid";
process.env.OPS_HUB_ACCESS_CLIENT_SECRET = "csecret";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const fetchSpy = vi.fn(async () => { throw new TypeError("fetch failed"); });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockClear();
  const db = getDb();
  migrate(db);
  for (const t of ["ops_blocks", "events", "calendars", "linked_accounts", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('a1',?,'google','x')").run(U);
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('cal1',?,'a1','primary','Main',1)").run(U);
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",all_day,raw) VALUES('e1',?,'google','a1:primary:e1','cal1','Lecture','2026-11-24T15:00:00.000Z','2026-11-24T16:00:00.000Z',0,'{"organizer":{"self":true}}')`).run(U);
  const ins = db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id) VALUES(?,?,?,?,?,?,?,?,?)`);
  ins.run("b1", U, "task", "t1", "Essay", "2026-11-24T17:00:00.000Z", "2026-11-24T18:30:00.000Z", "planner-cal", "gev-1");
  ins.run("b2", U, "job", "j1", "Fix CI", "2026-11-25T14:00:00.000Z", "2026-11-25T15:30:00.000Z", "planner-cal", "gev-2");
  ins.run("bx", U, "task", "t9", "Out of range", "2026-12-24T17:00:00.000Z", "2026-12-24T18:00:00.000Z", "planner-cal", "gev-9");
});
afterEach(() => vi.unstubAllGlobals());

describe("calendar view and scheduler blocks", () => {
  it("AC-9.1 scheduler blocks in the span come back as items on the Planner calendar beside the events", async () => {
    const { loadCalendarItems } = await import("@/components/calendar/data");
    const items = loadCalendarItems(getDb(), U, "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z");
    const titles = items.map((i) => i.title);
    expect(titles).toEqual(["Lecture", "Essay", "Fix CI"]);
    const essay = items.find((i) => i.title === "Essay")!;
    expect(essay).toMatchObject({ kind: "event", allDay: false, start: "2026-11-24T17:00:00.000Z", end: "2026-11-24T18:30:00.000Z" });
    expect(essay.calendars?.map((c) => c.name)).toEqual(["Planner"]);
    expect(essay.triageClass).toBeUndefined();
    expect(items.some((i) => i.title === "Out of range")).toBe(false);
  });

  it("AC-9.1 the blocks show on every calendar layer", async () => {
    const { loadCalendarItems } = await import("@/components/calendar/data");
    for (const layer of ["plan", "all"] as const) {
      const items = loadCalendarItems(getDb(), U, "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z", layer);
      expect(items.filter((i) => i.title === "Essay" || i.title === "Fix CI")).toHaveLength(2);
    }
  });

  it("AC-9.2 with the hub unreachable the calendar data loads without calling it", async () => {
    const { loadCalendarItems } = await import("@/components/calendar/data");
    const items = loadCalendarItems(getDb(), U, "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z");
    expect(items.map((i) => i.title)).toContain("Lecture");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("AC-9.1 scheduler blocks are not busy time for the next plan", async () => {
    const { busyFor } = await import("@/lib/ops/busy");
    const busy = busyFor(getDb(), U, "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z");
    expect(busy).toEqual([{ start: "2026-11-24T15:00:00.000Z", end: "2026-11-24T16:00:00.000Z" }]);
  });
});
