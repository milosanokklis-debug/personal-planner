import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import {
  acceptProposal,
  createMemory,
  deleteMemory,
  listContextMemories,
  listMemories,
  pinMemory,
  proposeMemories,
  recordSessionDecision,
  rejectProposal,
  updateMemory,
} from "@/lib/memory";

const NOW = "2026-01-01T00:00:00.000Z";
const A = "u-a";
const B = "u-b";

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  for (const [id, email] of [[A, "a@x.y"], [B, "b@x.y"]]) {
    db.prepare(
      "INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
    ).run(id, `g-${id}`, email, id, "p", NOW, NOW);
  }
  return db;
};

type Db = ReturnType<typeof setup>;

const mkSession = (db: Db, userId: string, id: string) =>
  db
    .prepare(
      `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source)
       VALUES(?,?,'Gym','2026-03-02T09:00:00.000Z','2026-03-02T10:00:00.000Z','planned',0,'agent')`,
    )
    .run(id, userId);

const session = (db: Db, id: string) =>
  db.prepare('SELECT status, locked, "start", "end" FROM planned_sessions WHERE id = ?').get(id) as {
    status: string; locked: number; start: string; end: string;
  };

const mem = (db: Db, userId: string) =>
  db.prepare("SELECT * FROM memories WHERE user_id = ?").all(userId) as {
    id: string; kind: string; content: string; pinned: number; source: string; status: string;
  }[];

// proposeMemories is a no-op now; tests that need proposed rows insert them directly.
const seedProposals = (db: Db, userId: string, items: { kind: string; content: string }[]) => {
  for (const i of items)
    db.prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES(?,?,?,?,'agent','proposed')").run(
      `p-${Math.random().toString(36).slice(2)}`, userId, i.kind, i.content,
    );
};

// Results are `{ ok: true, ... } | { ok: false, error }`; createMemory returns `{ ok: true, memory }`.
const idOf = (r: unknown): string => (r as { memory: { id: string } }).memory.id;

describe("planner memory library", () => {
  it("AC-1.1 migrate() creates planner tables and leaves core-0001 unchanged", () => {
    const db = setup();
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["planner_state", "assistant_messages", "assistant_usage", "memories"]));
    const applied = (db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name);
    expect(applied).toContain("planner-0001-init.sql");
    const core = readFileSync("src/lib/db/migrations/core-0001-init.sql", "utf8");
    expect(createHash("sha256").update(core).digest("hex")).toBe(
      "42f0ae5dbcebdeb01ae4c0a6aec7e00962a1d5a20db7ce6096fb2a4ddda044a9",
    );
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols("assistant_usage")).toEqual(
      expect.arrayContaining(["user_id", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd", "created_at"]),
    );
  });

  it("AC-1.2 user A's list, edit, pin and delete never touch user B's rows", () => {
    const db = setup();
    const a = createMemory(db, A, { kind: "preference", content: "A likes mornings" });
    const b = createMemory(db, B, { kind: "boundary", content: "B no weekends" });
    expect(a).toMatchObject({ ok: true });
    expect(listMemories(db, A).map((m) => m.content)).toEqual(["A likes mornings"]);
    expect(listMemories(db, B).map((m) => m.content)).toEqual(["B no weekends"]);

    expect(updateMemory(db, A, idOf(b), { content: "hacked" })).toMatchObject({ ok: false });
    expect(pinMemory(db, A, idOf(b), true)).toMatchObject({ ok: false });
    expect(deleteMemory(db, A, idOf(b))).toMatchObject({ ok: false });
    expect(mem(db, B)).toMatchObject([{ content: "B no weekends", pinned: 0 }]);

    expect(updateMemory(db, A, idOf(a), { content: "A likes evenings" })).toMatchObject({ ok: true });
    expect(pinMemory(db, A, idOf(a), true)).toMatchObject({ ok: true });
    expect(mem(db, A)).toMatchObject([{ content: "A likes evenings", pinned: 1 }]);
    expect(mem(db, B)).toHaveLength(1);
    expect(deleteMemory(db, A, idOf(a))).toMatchObject({ ok: true });
    expect(mem(db, A)).toHaveLength(0);
    expect(mem(db, B)).toHaveLength(1);
  });

  it("AC-1.2 content over 500 chars is rejected, exactly 500 is accepted", () => {
    const db = setup();
    expect(createMemory(db, A, { kind: "decision", content: "x".repeat(501) })).toMatchObject({ ok: false });
    expect(mem(db, A)).toHaveLength(0);
    const ok = createMemory(db, A, { kind: "decision", content: "x".repeat(500) });
    expect(ok).toMatchObject({ ok: true });
    expect(updateMemory(db, A, idOf(ok), { content: "y".repeat(501) })).toMatchObject({ ok: false });
    expect(mem(db, A)[0].content).toBe("x".repeat(500));
  });

  it("AC-1.3 proposeMemories is a no-op that returns ok", () => {
    const db = setup();
    const many = Array.from({ length: 8 }, (_, i) => ({ kind: "preference" as const, content: `p${i}` }));
    expect(proposeMemories(db, A, many)).toEqual({ ok: true });
    expect(mem(db, A)).toHaveLength(0);
  });

  it("AC-1.3 accept sets active, reject sets rejected, other users' proposals are refused", () => {
    const db = setup();
    seedProposals(db, A, [{ kind: "preference", content: "keep" }, { kind: "boundary", content: "drop" }]);
    const [keepRow, dropRow] = ["keep", "drop"].map((c) => mem(db, A).find((m) => m.content === c));
    expect(keepRow).toBeDefined();
    expect(dropRow).toBeDefined();
    const keep = keepRow!;
    const drop = dropRow!;
    expect(acceptProposal(db, B, keep.id)).toMatchObject({ ok: false });
    expect(rejectProposal(db, B, drop.id)).toMatchObject({ ok: false });
    expect(mem(db, A).every((m) => m.status === "proposed")).toBe(true);
    expect(acceptProposal(db, A, keep.id)).toMatchObject({ ok: true });
    expect(rejectProposal(db, A, drop.id)).toMatchObject({ ok: true });
    const after = mem(db, A);
    expect(after.find((m) => m.id === keep.id)?.status).toBe("active");
    expect(after.find((m) => m.id === drop.id)?.status).toBe("rejected");
  });

  it("AC-1.3 context list returns only active memories, pinned first", () => {
    const db = setup();
    createMemory(db, A, { kind: "preference", content: "plain" });
    const pinned = createMemory(db, A, { kind: "boundary", content: "pinned" });
    expect(pinned).toMatchObject({ ok: true });
    pinMemory(db, A, idOf(pinned), true);
    seedProposals(db, A, [{ kind: "decision", content: "proposed" }, { kind: "decision", content: "rejected" }]);
    const rej = mem(db, A).find((m) => m.content === "rejected");
    expect(rej).toBeDefined();
    rejectProposal(db, A, rej!.id);
    createMemory(db, B, { kind: "preference", content: "other user" });
    expect(listContextMemories(db, A).map((m) => m.content)).toEqual(["pinned", "plain"]);
  });

  it("AC-1.3 context order: pinned group first, creation order within each group, proposed/rejected excluded", () => {
    const db = setup();
    const ids: string[] = [];
    const mk = (c: string) => { const r = createMemory(db, A, { kind: "preference", content: c }); expect(r).toMatchObject({ ok: true }); ids.push(idOf(r)); return idOf(r); };
    const first = mk("pin-first");
    mk("u1");
    mk("u2");
    const last = mk("pin-last");
    mk("u3");
    pinMemory(db, A, first, true);
    pinMemory(db, A, last, true);
    seedProposals(db, A, [{ kind: "decision", content: "prop-pinned" }, { kind: "decision", content: "rej-pinned" }]);
    const prop = mem(db, A).find((m) => m.content === "prop-pinned")!;
    const rej = mem(db, A).find((m) => m.content === "rej-pinned")!;
    rejectProposal(db, A, rej.id);
    pinMemory(db, A, prop.id, true);
    pinMemory(db, A, rej.id, true);
    expect(listContextMemories(db, A).map((m) => m.content)).toEqual(["pin-first", "pin-last", "u1", "u2", "u3"]);
  });

  it("AC-1.4 accept locks the session and records no memory", () => {
    const db = setup();
    mkSession(db, A, "s1");
    expect(recordSessionDecision(db, A, "s1", "accept")).toMatchObject({ ok: true });
    expect(session(db, "s1")).toMatchObject({ locked: 1, status: "planned" });
    expect(mem(db, A)).toHaveLength(0);
  });

  it("AC-1.4 reject marks the session skipped and records no memory", () => {
    const db = setup();
    mkSession(db, A, "s1");
    expect(recordSessionDecision(db, A, "s1", "reject")).toMatchObject({ ok: true });
    expect(session(db, "s1").status).toBe("skipped");
    expect(mem(db, A)).toHaveLength(0);
  });

  it("AC-1.4 move sets new times, status moved, locked, and records no memory", () => {
    const db = setup();
    mkSession(db, A, "s1");
    const times = { start: "2026-03-03T15:00:00.000Z", end: "2026-03-03T16:00:00.000Z" };
    expect(recordSessionDecision(db, A, "s1", "move", times)).toMatchObject({ ok: true });
    expect(session(db, "s1")).toEqual({ status: "moved", locked: 1, ...times });
    expect(mem(db, A)).toHaveLength(0);
  });

  it("AC-1.4 another user's or unknown session is refused with not-found and no changes", () => {
    const db = setup();
    mkSession(db, A, "s1");
    const times = { start: "2026-03-03T15:00:00.000Z", end: "2026-03-03T16:00:00.000Z" };
    for (const action of ["accept", "reject", "move"] as const) {
      expect(recordSessionDecision(db, B, "s1", action, times)).toEqual({ ok: false, error: "not-found" });
    }
    expect(recordSessionDecision(db, A, "nope", "accept")).toEqual({ ok: false, error: "not-found" });
    expect(session(db, "s1")).toMatchObject({ status: "planned", locked: 0, start: "2026-03-02T09:00:00.000Z" });
    expect(mem(db, A)).toHaveLength(0);
    expect(mem(db, B)).toHaveLength(0);
  });

  it("AC-1.4 invalid move times are rejected without changes", () => {
    const db = setup();
    mkSession(db, A, "s1");
    const bad = [
      { start: "tomorrow", end: "later" },
      { start: "2026-03-03T16:00:00.000Z", end: "2026-03-03T15:00:00.000Z" },
      { start: "2026-03-03T16:00:00.000Z", end: "2026-03-03T16:00:00.000Z" },
    ];
    const unchanged = () => {
      expect(session(db, "s1")).toMatchObject({ status: "planned", locked: 0, start: "2026-03-02T09:00:00.000Z" });
      expect(mem(db, A)).toHaveLength(0);
    };
    for (const t of bad) {
      expect(recordSessionDecision(db, A, "s1", "move", t)).toEqual({ ok: false, error: "invalid-times" });
      unchanged();
    }
    expect(recordSessionDecision(db, A, "s1", "move")).toEqual({ ok: false, error: "invalid-times" });
    unchanged();
    const good = { start: "2026-03-03T15:00:00.000Z", end: "2026-03-03T16:00:00.000Z" };
    expect(recordSessionDecision(db, A, "s1", "move", good)).toMatchObject({ ok: true });
    expect(session(db, "s1")).toEqual({ status: "moved", locked: 1, ...good });
  });
});
