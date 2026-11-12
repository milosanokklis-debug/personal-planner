import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY, A, runAt, setupDb, useFakeCli } from "../fixtures/judgment/fake-run";
import { addAccount, addEmail, addEvent } from "../fixtures/judgment/week";

vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

const ids = (stdin: string) => (JSON.parse(stdin).emails as { id: string }[]).map((e) => e.id);
const pad = (i: number) => String(i).padStart(3, "0");

describe("V3 email backlog drains oldest-first, 100 per run, processed never re-sent", () => {
  it("V3 130 emails: run 1 sends the 100 oldest, run 2 only the remaining 30", async () => {
    const cli = useFakeCli(EMPTY);
    const db = setupDb();
    const acc = addAccount(db, A);
    for (let i = 0; i < 130; i++) {
      const d = new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString();
      addEmail(db, A, acc, { key: pad(i), sender: "p@uni.test", subject: `Mail ${i}`, received: d });
    }
    expect((await runAt(db, new Date("2026-02-02T09:00:00.000Z"))).status).toBe("ok");
    const first = cli.calls().filter((c) => c.agent === "extractor");
    expect(first).toHaveLength(1);
    expect(ids(first[0].stdin)).toEqual(Array.from({ length: 100 }, (_, i) => `em-${pad(i)}`));
    const judged = db.prepare("SELECT COUNT(*) n FROM email_items WHERE user_id=? AND judged_at IS NOT NULL").get(A) as { n: number };
    expect(judged.n).toBe(100);

    addEvent(db, A, { key: "bump", title: "Something new", start: "2026-02-04T15:00:00Z" }); // a change so the next run is not "no changes"
    await runAt(db, new Date("2026-02-02T10:00:00.000Z"));
    const second = cli.calls().filter((c) => c.agent === "extractor");
    expect(second).toHaveLength(2);
    expect(ids(second[1].stdin)).toEqual(Array.from({ length: 30 }, (_, i) => `em-${pad(100 + i)}`));
  });

  it("V3 emails are also marked processed when the extractor fails and the fallback runs", async () => {
    const cli = useFakeCli(EMPTY);
    process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
    const db = setupDb();
    const acc = addAccount(db, A);
    addEmail(db, A, acc, { key: "one", sender: "p@uni.test", subject: "Hello" });
    await runAt(db, new Date("2026-02-02T09:00:00.000Z"));
    expect(cli.calls().length).toBeGreaterThan(0);
    const r = db.prepare("SELECT judged_at FROM email_items WHERE id='em-one'").get() as { judged_at: string | null };
    expect(r.judged_at).not.toBeNull();
  });
});
