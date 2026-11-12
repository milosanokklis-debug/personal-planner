import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addPriority, listPriorities, updatePriority } from "@/lib/memory/priorities";
import { DEFAULT_PROFILE, getProfile, setProfile } from "@/lib/memory/profile";
import { contentHash, getTriage, upsertTriage } from "@/lib/triage/store";
import { addUser } from "../fixtures/judgment/week";

const A = "u-a";
const B = "u-b";
function fresh() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addUser(db, B);
  return db;
}
const H = contentHash({ title: "t", start: "2026-02-02T10:00:00Z", end: "2026-02-02T11:00:00Z" });

describe("store extras", () => {
  it("bad profile patch is atomic: nothing written when any part is invalid", () => {
    const db = fresh();
    expect(() => setProfile(db, A, { freeFloorMin: 90, sleep: { start: "bad" } })).toThrow();
    expect(db.prepare("SELECT count(*) n FROM user_profile").get()).toEqual({ n: 0 });
    expect(getProfile(db, A).freeFloorMin).toBe(DEFAULT_PROFILE.freeFloorMin);
    setProfile(db, A, { freeFloorMin: 90 });
    expect(() => setProfile(db, A, { freeFloorMin: 30, routines: { lunch: { start: "x" } } })).toThrow();
    expect(getProfile(db, A).freeFloorMin).toBe(90);
  });
  it("event_triage is unique per user: two users may triage the same event, same user twice is one row", () => {
    const db = fresh();
    upsertTriage(db, A, { eventId: "e1", class: "ask", contentHash: H });
    upsertTriage(db, A, { eventId: "e1", class: "essential", contentHash: H });
    upsertTriage(db, B, { eventId: "e1", class: "noise", contentHash: H });
    expect(db.prepare("SELECT count(*) n FROM event_triage WHERE user_id=? AND event_id='e1'").get(A)).toEqual({ n: 1 });
    expect(getTriage(db, A, "e1")?.class).toBe("essential");
    expect(getTriage(db, B, "e1")?.class).toBe("noise");
  });
  it("updatePriority rejects weight outside 1-5 and leaves the row unchanged", () => {
    const db = fresh();
    const p = addPriority(db, A, { name: "Finals", area: "school", weight: 3, rank: 1 });
    for (const w of [0, 6, -1, 2.5]) expect(() => updatePriority(db, A, p!.id, { weight: w })).toThrow();
    expect(listPriorities(db, A)[0].weight).toBe(3);
    expect(updatePriority(db, A, p!.id, { weight: 5 })?.weight).toBe(5);
  });
});
