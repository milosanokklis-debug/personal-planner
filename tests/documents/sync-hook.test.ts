import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runSync } from "@/lib/integrations";
import { addDocument, upsertGrant } from "@/lib/documents/store";
import { encrypt } from "@/lib/crypto";

const h = vi.hoisted(() => ({ safe: vi.fn(async (..._a: unknown[]) => {}) }));
vi.mock("@/lib/documents/poll", async (orig) => ({ ...(await orig<object>()), pollDocumentsSafe: h.safe }));

type Db = ReturnType<typeof openDb>;
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = new Date("2026-03-10T12:00:00.000Z");
const U = "u-1";
const ICS = "https://93.184.216.35/private/demo/basic.ics";
const BODY = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:Alpha\r\nDTSTART:20260910T150000Z\r\nDTEND:20260910T160000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

let db: Db;
const run = () => runSync({ id: U, email: "u@x.test" }, { runId: "r1", trigger: "manual" as const, now: NOW, db });

beforeEach(async () => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  h.safe.mockReset();
  h.safe.mockImplementation(async () => {});
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(U, "g", "u@x.test", "N", "p", T0, T0);
  const { addIcsAccount } = await import("@/lib/integrations/ics-source");
  vi.stubGlobal("fetch", async () => new Response(BODY, { status: 200, headers: { "retry-after": "0" } }));
  await addIcsAccount(db, U, { url: ICS, label: "Club" });
});
afterEach(() => vi.unstubAllGlobals());

describe("AC-7.2 runSync polls documents once after the accounts loop", () => {
  it("AC-7.2 calls pollDocumentsSafe exactly once with db, user id and now", async () => {
    let atCall: { synced: unknown; events: number } | undefined;
    h.safe.mockImplementation(async () => {
      atCall = {
        synced: (db.prepare("SELECT last_sync_at FROM linked_accounts WHERE user_id=?").get(U) as { last_sync_at: string | null }).last_sync_at,
        events: (db.prepare("SELECT COUNT(*) n FROM events WHERE user_id=?").get(U) as { n: number }).n,
      };
    });
    const res = await run();
    expect(res.status).toBe("ok");
    expect(atCall?.synced).toBeTruthy();
    expect(atCall?.events).toBeGreaterThan(0);
    expect(h.safe).toHaveBeenCalledTimes(1);
    expect(h.safe.mock.calls[0][0]).toBe(db);
    expect(h.safe.mock.calls[0][1]).toBe(U);
    expect(h.safe.mock.calls[0][2]).toEqual(NOW);
  });

  it("AC-7.2 a throwing poll leaves status, summary and account status unchanged", async () => {
    h.safe.mockReset();
    h.safe.mockImplementation(async () => {});
    await run();
    const base = await run();
    h.safe.mockReset();
    h.safe.mockImplementation(async () => {
      throw new Error("docs exploded");
    });
    const res = await run();
    expect(h.safe).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(base.status);
    expect(res.summary).toEqual(base.summary);
    expect(res.status).toBe("ok");
    expect((db.prepare("SELECT status, last_error FROM linked_accounts WHERE user_id=?").get(U) as Record<string, unknown>)).toEqual({ status: "active", last_error: null });
  });
});

describe("AC-7.2 pollDocumentsSafe", () => {
  it("AC-7.2 does nothing for a user with no documents and swallows errors for one with documents", async () => {
    const real = await vi.importActual<typeof import("@/lib/documents/poll")>("@/lib/documents/poll");
    expect(typeof real.pollDocumentsSafe).toBe("function");
    await expect(real.pollDocumentsSafe(db, U, NOW)).resolves.toBeUndefined();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('acc','u-1','google','x',?,?)").run(T0, T0);
    const g = upsertGrant(db, U, { linkedAccountId: "acc", scopes: "s", accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
    addDocument(db, U, { grantId: g.id, fileId: "f1", title: "D", webUrl: "https://docs.google.com/f1" });
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    await expect(real.pollDocumentsSafe(db, U, NOW)).resolves.toBeUndefined();
  });
});

describe("AC-7.2 real poll inside runSync uses the production DocAgent", () => {
  it("AC-7.2 a changed doc yields a new extraction via the claude CLI and runSync status is unchanged", async () => {
    const real = await vi.importActual<typeof import("@/lib/documents/poll")>("@/lib/documents/poll");
    h.safe.mockImplementation(real.pollDocumentsSafe as never);
    const fx = (n: string) => fileURLToPath(new URL(n, import.meta.url));
    process.env.PLANNER_CLAUDE_BIN = fx("../fixtures/planner/fake-claude.mjs");
    process.env.FAKE_CLAUDE_FIXTURE = fx("./fixtures/agent-sonnet-basic.json");
    const changed = JSON.parse(readFileSync(fx("./fixtures/drive-meta-doc-changed.json"), "utf8"));
    const doc2 = readFileSync(fx("./fixtures/doc-v2.txt"), "utf8");
    const acc = (db.prepare("SELECT id FROM linked_accounts WHERE user_id=?").get(U) as { id: string }).id;
    const g = upsertGrant(db, U, { linkedAccountId: acc, scopes: "s", accessTokenEnc: encrypt("a"), refreshTokenEnc: encrypt("r"), expiresAt: "2099-01-01T00:00:00.000Z" });
    const d = addDocument(db, U, { grantId: g.id, fileId: "fileAAAAAAAA1", title: "Spring Plan", webUrl: "https://docs.google.com/document/d/fileAAAAAAAA1" });
    const ics = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/export")) return new Response(doc2, { status: 200 });
      if (url.includes("/drive/v3/files/")) return Response.json(changed);
      return new Response(BODY, { status: 200, headers: { "retry-after": "0" } });
    });
    vi.stubGlobal("fetch", ics);
    const res = await run();
    expect(res.status).toBe("ok");
    const n = (db.prepare("SELECT COUNT(*) n FROM doc_extractions WHERE document_id=?").get(d.id) as { n: number }).n;
    expect(n).toBeGreaterThan(0);
    expect((db.prepare("SELECT COUNT(*) n FROM doc_items").get() as { n: number }).n).toBeGreaterThan(0);
  });
});
