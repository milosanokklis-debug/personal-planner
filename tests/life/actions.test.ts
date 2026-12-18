process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));

import { addTaskAction, completeTaskAction, rescheduleTaskAction } from "@/app/(life)/life/actions";

const row = (id: string) => getDb().prepare("SELECT * FROM todos WHERE id=?").get(id) as Record<string, unknown>;
const paths = () => revalidatePath.mock.calls.map((c) => c[0]).sort();

beforeAll(() => {
  const db = getDb();
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','g1','u1@x.test'),('u2','g2','u2@x.test')").run();
  db.prepare("INSERT INTO todos(id,user_id,title) VALUES('mine','u1','Mine'),('theirs','u2','Theirs')").run();
});
afterEach(() => revalidatePath.mockClear());

describe("life task actions", () => {
  it("addTaskAction adds the task and revalidates /life and /life/tasks", async () => {
    expect(await addTaskAction({ title: " Call mom ", due: null })).toEqual({ ok: true });
    expect(getDb().prepare("SELECT title FROM todos WHERE user_id='u1' AND title='Call mom'").get()).toBeTruthy();
    expect(paths()).toEqual(["/life", "/life/tasks"]);
  });

  it("addTaskAction rejects bad input without revalidating", async () => {
    expect(await addTaskAction({ title: "" })).toMatchObject({ ok: false, error: expect.any(String) });
    expect(await addTaskAction(null as never)).toMatchObject({ ok: false, error: expect.any(String) });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("completeTaskAction sets and clears done, and refuses another user's task", async () => {
    expect(await completeTaskAction("mine", true)).toEqual({ ok: true });
    expect(row("mine").done_at).toEqual(expect.any(String));
    expect(paths()).toEqual(["/life", "/life/tasks"]);
    expect(await completeTaskAction("mine", false)).toEqual({ ok: true });
    expect(row("mine").done_at).toBeNull();
    revalidatePath.mockClear();
    expect(await completeTaskAction("theirs", true)).toEqual({ ok: false, error: "Task not found" });
    expect(await completeTaskAction("mine", "yes" as never)).toMatchObject({ ok: false });
    expect(row("theirs").done_at).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rescheduleTaskAction sets or clears the date and rejects a bad one", async () => {
    expect(await rescheduleTaskAction("mine", "2026-03-01")).toEqual({ ok: true });
    expect(row("mine").due).toBe("2026-03-01");
    expect(paths()).toEqual(["/life", "/life/tasks"]);
    revalidatePath.mockClear();
    expect(await rescheduleTaskAction("mine", "2026-02-31")).toMatchObject({ ok: false });
    expect(await rescheduleTaskAction("theirs", "2026-03-01")).toEqual({ ok: false, error: "Task not found" });
    expect(await rescheduleTaskAction(42 as never, "2026-03-01")).toMatchObject({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await rescheduleTaskAction("mine", null)).toEqual({ ok: true });
    expect(row("mine").due).toBeNull();
  });

  it("returns an error instead of throwing when the database fails", async () => {
    const spy = vi.spyOn(getDb(), "prepare").mockImplementation(() => {
      throw new Error("db down");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await completeTaskAction("mine", true)).toEqual({ ok: false, error: "Couldn't save the task. Try again." });
      expect(log).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }
  });
});
