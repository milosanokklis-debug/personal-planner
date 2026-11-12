import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { createEmailTodos } from "@/lib/todos/email";
import { skipAllLikeEvent, skipAllLikeSender } from "@/lib/triage/actions";
import { addRule, listRules } from "@/lib/triage/store";
import { DEFAULT_PROFILE } from "@/lib/memory/profile";
import { EMAIL_TASKS, EMAILS, EXTRACTION, addAccount, addEmail, addEvent, addUser, seedWeek } from "../fixtures/judgment/week";

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/extractor")>()), runExtractor: (...a: unknown[]) => h.ext(...a) }));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: (...a: unknown[]) => h.write(...a) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));

const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-04T15:00:00.000Z");
beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EXTRACTION });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
});
function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
const run = (db: ReturnType<typeof setup>, opts = {}) => runPlanner(USER, { runId: randomUUID(), trigger: "manual" as const, now: NOW, db }, opts);

describe("finish review fixes", () => {
  it("a replan with days does not mark events synced on other days as processed", async () => {
    const db = setup();
    seedWeek(db, A);
    expect((await run(db)).status).toBe("ok");
    expect((await run(db)).status).toBe("skipped");
    addEvent(db, A, { key: "late", title: "Late arrival", start: "2026-02-06T15:00:00Z" });
    expect((await run(db, { days: ["2026-02-05"] })).status).toBe("ok");
    expect((await run(db)).status).not.toBe("skipped");
  });

  it("emails from a noise sender rule create no to-dos", () => {
    const db = setup();
    const acc = addAccount(db, A);
    for (const e of EMAILS) addEmail(db, A, acc, e);
    const before = createEmailTodos(db, A, EMAIL_TASKS).length;
    expect(before).toBeGreaterThan(0);
    const db2 = setup();
    const acc2 = addAccount(db2, A);
    for (const e of EMAILS) addEmail(db2, A, acc2, e);
    addRule(db2, A, { sender: "advisor@uni.test", class: "noise", origin: "answer" });
    const ids = createEmailTodos(db2, A, EMAIL_TASKS);
    expect(ids.length).toBeLessThan(before);
    const refs = db2.prepare("SELECT source_ref FROM todos WHERE user_id=?").all(A) as { source_ref: string }[];
    expect(refs.map((r) => r.source_ref)).not.toContain("em-reply");
    expect(skipAllLikeSender).toBeTypeOf("function");
  });

  it("skipAllLikeEvent updates a pre-existing rule with another class instead of throwing", () => {
    const db = setup();
    addAccount(db, A); addEvent(db, A, { key: "e1", title: "Club", start: "2026-02-05T15:00:00Z" });
    addRule(db, A, { calendarId: `cal-main-${A}`, titleNorm: "club", class: "optional", origin: "answer" });
    const e = db.prepare('SELECT id, title, "start", "end", calendar_id FROM events WHERE id=?').get("ev-e1") as never;
    expect(() => skipAllLikeEvent(db, A, e)).not.toThrow();
    const rules = listRules(db, A).filter((r) => r.titleNorm === "club");
    expect(rules).toHaveLength(1);
    expect(rules[0].class).toBe("noise");
  });

  it("the default profile has no travelBufferMin", () => {
    expect("travelBufferMin" in (DEFAULT_PROFILE as object)).toBe(false);
  });
});
