import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opslane-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const FROM = "2026-11-23T00:00:00.000Z";
const TO = "2026-11-30T00:00:00.000Z";

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  for (const t of ["ops_blocks", "events", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  const cols = (db.prepare("PRAGMA table_info(ops_blocks)").all() as { name: string; notnull: number; dflt_value: unknown }[]);
  const block = (id: string, kind: string, ref: string, start: string, end: string) => {
    const v: Record<string, unknown> = { id, user_id: U, kind, ref_id: ref, title: `${kind} ${id}`, start, end, external_event_id: `ev-${id}`, calendar_id: "cal-planner" };
    const names = cols.map((c) => c.name).filter((n) => n in v);
    db.prepare(`INSERT INTO ops_blocks(${names.map((n) => `"${n}"`).join(",")}) VALUES(${names.map(() => "?").join(",")})`).run(...names.map((n) => v[n]));
  };
  block("b1", "task", "t1", "2026-11-24T14:00:00.000Z", "2026-11-24T15:00:00.000Z");
  block("b2", "job", "j1", "2026-11-24T16:00:00.000Z", "2026-11-24T17:00:00.000Z");
  block("b3", "course", "course:Bio", "2026-11-25T14:00:00.000Z", "2026-11-25T15:00:00.000Z");
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",all_day) VALUES(?,?,'manual',?,?,?,?,0)`).run("e1", U, "manual:e1", "Dentist", "2026-11-24T18:00:00.000Z", "2026-11-24T19:00:00.000Z");
});

describe("work lane", () => {
  it("AC-10.1 calendar items mark job blocks lane work and task and course blocks lane personal", async () => {
    const { loadCalendarItems } = await import("@/components/calendar/data");
    const items = loadCalendarItems(db, U, FROM, TO, "all");
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get("ops:b1")?.lane).toBe("personal");
    expect(byId.get("ops:b2")?.lane).toBe("work");
    expect(byId.get("ops:b3")?.lane).toBe("personal");
    expect(byId.get("e1")?.lane).toBeUndefined();
  });

  it("AC-10.2 a lane filter keeps only that lane's ops items and every non-ops item", async () => {
    const { loadCalendarItems } = await import("@/components/calendar/data");
    const { filterItemsByLane } = await import("@/lib/ops/lane");
    const items = loadCalendarItems(db, U, FROM, TO, "all");
    expect(filterItemsByLane(items, "work").map((i) => i.id).sort()).toEqual(["e1", "ops:b2"]);
    expect(filterItemsByLane(items, "personal").map((i) => i.id).sort()).toEqual(["e1", "ops:b1", "ops:b3"]);
    expect(filterItemsByLane(items, null)).toHaveLength(items.length);
  });

  it("AC-10.2 hub tasks and jobs filter by their lane; a bad lane value means no filter", async () => {
    const { filterByLane, parseLane } = await import("@/lib/ops/lane");
    const list = [{ id: "a", lane: "work" as const }, { id: "b", lane: "personal" as const }, { id: "c", lane: "work" as const }];
    expect(filterByLane(list, "work").map((x) => x.id)).toEqual(["a", "c"]);
    expect(filterByLane(list, "personal").map((x) => x.id)).toEqual(["b"]);
    expect(parseLane("work")).toBe("work");
    expect(parseLane("personal")).toBe("personal");
    expect(parseLane("all")).toBeNull();
    expect(parseLane(undefined)).toBeNull();
    expect(filterByLane(list, parseLane("bogus"))).toHaveLength(3);
  });

  it("AC-10.2 calendar links keep the lane filter", async () => {
    const { calHref } = await import("@/components/calendar/format");
    expect(calHref("week", "2026-11-24", "plan", "work")).toBe("/calendar?view=week&date=2026-11-24&lane=work");
    expect(calHref("day", "2026-11-24", "all", "personal")).toBe("/calendar?view=day&date=2026-11-24&layer=all&lane=personal");
    expect(calHref("day", "2026-11-24", "all")).toBe("/calendar?view=day&date=2026-11-24&layer=all");
  });
});

describe("jobs page lane tabs", () => {
  it("a missing, 'all' or junk ?lane is personal; 'work' is work", async () => {
    const { jobsTabLane } = await import("@/lib/ops/lane");
    expect(jobsTabLane(undefined)).toBe("personal");
    expect(jobsTabLane("all")).toBe("personal");
    expect(jobsTabLane("bogus")).toBe("personal");
    expect(jobsTabLane(["work"])).toBe("personal");
    expect(jobsTabLane("personal")).toBe("personal");
    expect(jobsTabLane("work")).toBe("work");
  });

  it("devices filter by lane like jobs", async () => {
    const { filterByLane } = await import("@/lib/ops/lane");
    const devices = [{ id: "d1", lane: "work" as const }, { id: "d2", lane: "personal" as const }];
    expect(filterByLane(devices, "work").map((d) => d.id)).toEqual(["d1"]);
    expect(filterByLane(devices, "personal").map((d) => d.id)).toEqual(["d2"]);
  });
});
