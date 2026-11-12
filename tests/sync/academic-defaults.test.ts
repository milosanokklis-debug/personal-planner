import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

describe("academic_periods defaults", () => {
  it("accepts a minimal insert and defaults source to manual with a non-empty external_id", () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("acc1", "sub-acc1", "a@x.y");
    const ins = () =>
      db
        .prepare(`INSERT INTO academic_periods(id,user_id,kind,title,"start","end") VALUES(?,?,?,?,?,?)`)
        .run("p1", "acc1", "break", "break", "2026-11-16T05:00:00.000Z", "2026-11-17T05:00:00.000Z");
    expect(ins).not.toThrow();
    const row = db.prepare("SELECT source, external_id FROM academic_periods WHERE id=?").get("p1") as
      | { source: string; external_id: string }
      | undefined;
    expect(row?.source).toBe("manual");
    expect(typeof row?.external_id === "string" && row.external_id.length > 0).toBe(true);
  });
});
