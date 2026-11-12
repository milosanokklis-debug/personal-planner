import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addAcademicSource, syncAcademic } from "@/lib/integrations/academic";
import { addCanvasAccount, syncCanvas } from "@/lib/integrations/canvas";
import { addIcsAccount, syncIcs } from "@/lib/integrations/ics-source";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, string | null>;
const NOW = new Date("2026-09-01T12:00:00Z");
const U = "u-1";
const BASE = "https://lms.example.edu";
const TOKEN = "tok-secret-123";
const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const FEED_URL = "https://cal.example.edu/feed-secret/cal.ics";
const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");

let db: Db;
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;
const corruptMeta = (id: string, field: string) => {
  const m = JSON.parse(acct(id).meta as string);
  m[field] = "garbage";
  db.prepare("UPDATE linked_accounts SET meta=? WHERE id=?").run(JSON.stringify(m), id);
};

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g1", "a@b.c", "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
  vi.stubGlobal("fetch", async () => new Response("[]"));
});
afterEach(() => vi.unstubAllGlobals());

type Case = [string, () => Promise<{ id: string }>, (id: string) => Promise<{ status: string }>, (id: string) => void];
const canvasSync = (id: string) => syncCanvas(db, U, id, { now: NOW, lookup: pub });
const cases: Case[] = [
  ["canvas feed-only with wrong key",
    () => addCanvasAccount(db, U, { feedUrl: FEED_URL, lookup: pub }), canvasSync,
    () => { process.env.TOKEN_ENCRYPTION_KEY = OTHER_KEY; }],
  ["canvas feed-only with corrupt urlEnc",
    () => addCanvasAccount(db, U, { feedUrl: FEED_URL, lookup: pub }), canvasSync,
    (id) => corruptMeta(id, "urlEnc")],
  ["canvas REST with bad token",
    () => addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub }), canvasSync,
    (id) => db.prepare("UPDATE linked_accounts SET access_token_enc='garbage' WHERE id=?").run(id)],
  ["canvas REST with corrupt baseUrlEnc",
    () => addCanvasAccount(db, U, { baseUrl: BASE, token: TOKEN, lookup: pub }), canvasSync,
    (id) => corruptMeta(id, "baseUrlEnc")],
  ["ics with corrupt url",
    () => addIcsAccount(db, U, { url: FEED_URL, lookup: pub }),
    (id) => syncIcs(db, U, id, { now: NOW, lookup: pub }),
    (id) => corruptMeta(id, "urlEnc")],
  ["academic with corrupt url",
    () => addAcademicSource(db, U, { url: FEED_URL, lookup: pub }),
    (id) => syncAcademic(db, U, id, { now: NOW, lookup: pub }),
    (id) => corruptMeta(id, "urlEnc")],
];

describe("undecryptable secrets mark the account for reauth", () => {
  for (const [name, add, sync, breakIt] of cases) {
    it(`${name}: resolves with error, status reauth, safe last_error`, async () => {
      const { id } = await add();
      breakIt(id);
      const result = await sync(id).then((r) => ({ ok: true as const, r }), (e) => ({ ok: false as const, e }));
      expect(result.ok, "sync must not throw").toBe(true);
      if (!result.ok) return;
      expect(result.r.status).toBe("error");
      const row = acct(id);
      expect(row.status).toBe("reauth");
      expect(row.last_error).toBeTruthy();
      const err = String(row.last_error);
      for (const secret of ["http", "cal.example.edu", "lms.example.edu", "feed-secret", TOKEN, "garbage"])
        expect(err).not.toContain(secret);
    });
  }
});
