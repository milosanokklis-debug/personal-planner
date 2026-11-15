import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addUser } from "../fixtures/judgment/week";

// calendar-merge-0002 on a database that already has plan_notes rows written by the old code (no kind column).
const MIG = join(process.cwd(), "src/lib/db/migrations");
const NAME = "calendar-merge-0002-conflicts.sql";
const OLD: [string, string][] = [
  ["event:e1", "Hidden from planning: overlaps \"X\". Kept \"X\"."],
  ["event:e2", "Dropped: the week is full, so this optional commitment is left off the plan."],
  ["event:e3", "Kept: a deadline is at risk, but dropping this commitment would not help."],
  ["todo:t1", "Deadline at risk: may not fit before 2026-02-06."],
  ["event:e4", "Assumed fixed: unclear whether this is fixed"],
];

describe("calendar merge: migration 0002 on an existing database", () => {
  it("AC-3.m derives kinds from old note text, keys by (user_id, ref, kind), records the migration once", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    try {
      cpSync(MIG, dir, { recursive: true });
      rmSync(join(dir, NAME));
      const db = openDb(":memory:");
      migrate(db, dir);
      addUser(db, "u-a");
      for (const [ref, note] of OLD) db.prepare("INSERT INTO plan_notes(id,user_id,ref,note) VALUES(?,?,?,?)").run(randomUUID(), "u-a", ref, note);

      migrate(db); // applies 0002 only
      const kinds = db.prepare("SELECT ref, kind FROM plan_notes WHERE user_id=? ORDER BY ref").all("u-a") as { ref: string; kind: string }[];
      expect(Object.fromEntries(kinds.map((k) => [k.ref, k.kind]))).toEqual({
        "event:e1": "conflict", "event:e2": "overflow", "event:e3": "overflow", "todo:t1": "overflow", "event:e4": "triage",
      });
      // Unique on (user_id, ref, kind): the same ref may hold two kinds, but not the same kind twice.
      const ins = (kind: string) => db.prepare("INSERT INTO plan_notes(id,user_id,ref,kind,note) VALUES(?,?,?,?,?)").run(randomUUID(), "u-a", "event:e1", kind, "n");
      expect(() => ins("triage")).not.toThrow();
      expect(() => ins("conflict")).toThrow(/UNIQUE/i);

      const rec = () => db.prepare("SELECT name FROM _migrations WHERE name=?").all(NAME).length;
      expect(rec()).toBe(1);
      migrate(db);
      expect(rec()).toBe(1);
      expect(db.prepare("SELECT COUNT(*) AS n FROM plan_notes WHERE user_id=?").get("u-a")).toEqual({ n: OLD.length + 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
