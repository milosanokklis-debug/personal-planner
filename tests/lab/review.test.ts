// Review fixes: profile floor vs candidate placement, and wider denylist columns.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { DEFAULT_PLACEMENT_CONFIG } from "@/lib/planner/place/config";
import { addUser } from "../fixtures/judgment/week";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const NOW = new Date("2026-02-02T09:00:00.000Z");

describe("review: profile floor", () => {
  const floor = (placement: object | undefined) => {
    const db = openDb(":memory:");
    migrate(db);
    addUser(db, "u1");
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), "u1", "America/New_York", "{}");
    setProfile(db, "u1", { freeFloorMin: 90 });
    return buildPlanFrame(db, "u1", { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 86400000, placement }).input.profile.freeFloorMin;
  };
  it("a full default placement does not override the user's profile floor", () => {
    expect(floor({ ...DEFAULT_PLACEMENT_CONFIG })).toBe(90);
    expect(floor(undefined)).toBe(90);
  });
  it("a candidate that changed floorMin still wins", () => expect(floor({ ...DEFAULT_PLACEMENT_CONFIG, floorMin: 1200 })).toBe(1200));
});

describe("review: denylist columns", () => {
  let tmp = "";
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));
  it("covers free-text columns and per-line terms", async () => {
    tmp = mkdtempSync(join(tmpdir(), "rev-"));
    mkdirSync(tmp, { recursive: true });
    const db = openDb(join(tmp, "planner.db"));
    migrate(db);
    db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "s", "x@example.com", "Xavier");
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run("us", "u1", "UTC", "{}");
    db.prepare("INSERT INTO memories (id, user_id, kind, content) VALUES (?,?,?,?)").run("m1", "u1", "preference", "Prefers Quokkafirst walks\nand also Zygomorphic stretching");
    db.prepare("INSERT INTO priorities (id, user_id, name, area, weight, rank, notes) VALUES (?,?,?,?,?,?,?)").run("p1", "u1", "Wombatname Priority", "school", 3, 1, "Notes about Platypusnote");
    db.prepare("INSERT INTO assistant_messages (id, user_id, role, content) VALUES (?,?,?,?)").run("a1", "u1", "user", "tell Narwhalmsg now");
    db.prepare("INSERT INTO academic_periods (id, user_id, kind, title, \"start\", \"end\") VALUES (?,?,?,?,?,?)").run("ap", "u1", "term", "Axolotl Term", "2026-01-01", "2026-05-01");
    db.close();
    const { buildDenylist } = await import(/* @vite-ignore */ join(PW, "lab/scrub.ts"));
    const list = buildDenylist(tmp) as string[];
    for (const t of ["wombatname priority", "notes about platypusnote", "tell narwhalmsg now", "axolotl term", "and also zygomorphic stretching"]) expect(list, t).toContain(t);
    expect(list.some((t) => t.includes("quokkafirst"))).toBe(true);
  });
});
