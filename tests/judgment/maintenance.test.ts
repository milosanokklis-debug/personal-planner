import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { createMaintenanceTodos } from "@/lib/todos/maintenance";
import { addAccount, addEmail, addUser } from "../fixtures/judgment/week";

const gmail = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: (_t, k) => (typeof k === "string" ? (...a: unknown[]) => { gmail.calls.push(`${k}:${a.length}`); return undefined; } : undefined) }));

const A = "u-a";
const B = "u-b";
const MON = "2026-02-02T09:00:00.000Z"; // ISO week 6
const NEXT_MON = "2026-02-09T09:00:00.000Z";
function addPromo(db: ReturnType<typeof openDb>) {
  const acc = `acc-${A}`;
  // 7 promo-like messages older than 30 days (4 from deals@, 2 from news@, 1 from promo@), 2 recent promo, 2 normal
  const old = (k: string, sender: string, i: number) =>
    addEmail(db, A, acc, { key: `${k}${i}`, sender, subject: "Big sale", snippet: "unsubscribe here", received: `2025-12-${String(1 + i).padStart(2, "0")}T00:00:00Z` });
  for (let i = 0; i < 4; i++) old("d", "deals@shop.test", i);
  for (let i = 0; i < 2; i++) old("n", "newsletter@digest.test", i);
  old("p", "noreply@promo.test", 0);
  addEmail(db, A, acc, { key: "recent", sender: "deals@shop.test", subject: "New sale", snippet: "unsubscribe", received: "2026-01-30T00:00:00Z" });
}
function setup(promo = true) {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addUser(db, B);
  const acc = addAccount(db, A, "me@gmail.test");
  if (promo) addPromo(db);
  addEmail(db, A, acc, { key: "real", sender: "prof@uni.test", subject: "Office hours moved", snippet: "see you Tuesday", received: "2025-11-01T00:00:00Z" });
  return db;
}
const maint = (db: ReturnType<typeof setup>, userId = A) =>
  db.prepare("SELECT title, source_ref, priority FROM todos WHERE user_id=? AND source='maintenance' ORDER BY rowid").all(userId) as { title: string; source_ref: string; priority: number | null }[];

describe("AC-4.5 maintenance to-dos", () => {
  it("AC-4.5 creates at most 3 per ISO week, one per rule key, with counts from the emails", () => {
    const db = setup();
    const ids = createMaintenanceTodos(db, A, MON);
    const rows = maint(db);
    expect(ids).toHaveLength(3);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.source_ref)).size).toBe(3);
    const clean = rows.find((r) => /clean out old emails/i.test(r.title));
    expect(clean?.title).toMatch(/\(7 promo-like messages older than 30 days in me@gmail\.test\)/);
    expect(rows.some((r) => /unsubscribe from your top 3 bulk senders/i.test(r.title))).toBe(true);
    expect(rows.some((r) => /review this week's calendar/i.test(r.title))).toBe(true);
    for (const r of rows) expect(r.priority ?? 0).toBeLessThanOrEqual(1);
  });
  it("AC-4.5 with four eligible rules (Monday, first week of month) exactly 3 are created in D18 order; backup is cut", () => {
    // 2026-02-02: Monday and day-of-month <= 7, so clean, unsubscribe, review and monthly backup are all eligible.
    const db = setup();
    const ids = createMaintenanceTodos(db, A, MON);
    expect(ids).toHaveLength(3);
    const titles = maint(db).map((r) => r.title);
    expect(titles).toHaveLength(3);
    expect(titles.some((t) => /back up|organise files/i.test(t))).toBe(false);
  });
  it("AC-4.5 backup is a monthly rule: created in the first week of a month when a slot is free", () => {
    // 2026-03-02 (Mon, first week): no promo mail, so only review + backup are eligible.
    const db = setup(false);
    expect(createMaintenanceTodos(db, A, "2026-03-02T09:00:00.000Z")).toHaveLength(2);
    const titles = maint(db).map((r) => r.title);
    expect(titles.some((t) => /review this week's calendar/i.test(t))).toBe(true);
    expect(titles.some((t) => /back up|organise files/i.test(t))).toBe(true);
    // later weeks of March: backup not eligible again
    expect(maint(db)).toHaveLength(2);
    expect(createMaintenanceTodos(db, A, "2026-03-09T09:00:00.000Z").length).toBe(1); // review only
    expect(maint(db).filter((r) => /back up|organise files/i.test(r.title))).toHaveLength(1);
  });
  it("AC-4.5 partial week: a later run adds the missing key without duplicating existing ones, up to the cap", () => {
    const db = setup(false);
    createMaintenanceTodos(db, A, "2026-03-02T09:00:00.000Z");
    const before = maint(db);
    expect(before).toHaveLength(2);
    // promo mail arrives later in the same ISO week
    addPromo(db);
    const added = createMaintenanceTodos(db, A, "2026-03-04T09:00:00.000Z");
    expect(added).toHaveLength(1);
    const rows = maint(db);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.source_ref)).size).toBe(3);
    for (const b of before) expect(rows.filter((r) => r.source_ref === b.source_ref)).toHaveLength(1);
    expect(rows.some((r) => /clean out old emails/i.test(r.title))).toBe(true);
    expect(createMaintenanceTodos(db, A, "2026-03-05T09:00:00.000Z")).toHaveLength(0);
  });
  it("AC-4.5 rerunning the same week adds none; the next week adds again, still capped", () => {
    const db = setup();
    createMaintenanceTodos(db, A, MON);
    expect(maint(db)).toHaveLength(3);
    expect(createMaintenanceTodos(db, A, "2026-02-04T09:00:00.000Z")).toHaveLength(0);
    expect(maint(db)).toHaveLength(3);
    const more = createMaintenanceTodos(db, A, NEXT_MON);
    expect(more.length).toBeGreaterThan(0);
    expect(more.length).toBeLessThanOrEqual(3);
  });
  it("AC-4.5 is per user", () => {
    const db = setup();
    createMaintenanceTodos(db, A, MON);
    expect(maint(db, A)).toHaveLength(3);
    expect(maint(db, B)).toHaveLength(0);
  });
  it("AC-4.5 never calls or imports a Gmail write API", () => {
    const db = setup();
    createMaintenanceTodos(db, A, MON);
    expect(maint(db)).toHaveLength(3);
    expect(gmail.calls).toEqual([]);
    for (const f of ["maintenance.ts", "email.ts"]) {
      const src = readFileSync(join(process.cwd(), "src/lib/todos", f), "utf8");
      expect(src, f).not.toMatch(/from\s+["'][^"']*gmail/i);
      expect(src, f).not.toMatch(/messages\.(modify|trash|delete|batch)|users\.messages\.send/i);
    }
  });
});
