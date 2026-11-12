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
const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const ICS_URL = "https://cal.example.edu/feed-demo/cal.ics";
const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");

let db: Db;
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;
const stubFetch = (h: (url: URL) => Response) =>
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    h(new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)));

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g1", "a@b.c", "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
});
afterEach(() => vi.unstubAllGlobals());

const vevent = (summary: string, dtstart: string, dtend: string) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//T//EN\r\nBEGIN:VEVENT\r\nUID:x1@t\r\nSUMMARY:${summary}\r\nDTSTART:${dtstart}\r\nDTEND:${dtend}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

describe("source error handling", () => {
  it("E-1 timed Final Exams VEVENT is stored as a date-only exclusive period", async () => {
    stubFetch(() => new Response(vevent("Final Exams", "20261214T140000Z", "20261214T170000Z")));
    const { id } = await addAcademicSource(db, U, { url: ICS_URL, lookup: pub });
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    const rows = db.prepare("SELECT * FROM academic_periods WHERE user_id=?").all(U) as Row[];
    expect(rows.map((r) => [r.title, r.start, r.end])).toEqual([
      ["Final Exams", "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z"],
    ]);
  });

  it("E-1b timed event ending exactly at New York midnight stores the exclusive end at that midnight", async () => {
    stubFetch(() => new Response(vevent("Final Exams", "20261215T010000Z", "20261215T050000Z")));
    const { id } = await addAcademicSource(db, U, { url: ICS_URL, lookup: pub });
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    const rows = db.prepare("SELECT * FROM academic_periods WHERE user_id=?").all(U) as Row[];
    expect(rows.map((r) => [r.title, r.start, r.end])).toEqual([
      ["Final Exams", "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z"],
    ]);
  });

  it("E-1c late-evening EDT event whose UTC date differs from the New York date keeps the New York date", async () => {
    stubFetch(() => new Response(vevent("Final Exams", "20260915T000000Z", "20260915T020000Z")));
    const { id } = await addAcademicSource(db, U, { url: ICS_URL, lookup: pub });
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    const rows = db.prepare("SELECT * FROM academic_periods WHERE user_id=?").all(U) as Row[];
    expect(rows.map((r) => [r.title, r.start, r.end])).toEqual([
      ["Final Exams", "2026-09-14T00:00:00.000Z", "2026-09-15T00:00:00.000Z"],
    ]);
  });

  it("E-1d multi-day timed VEVENT is stored as a date-only exclusive period spanning its days", async () => {
    stubFetch(() => new Response(vevent("Final Exams", "20261214T140000Z", "20261216T170000Z")));
    const { id } = await addAcademicSource(db, U, { url: ICS_URL, lookup: pub });
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    const rows = db.prepare("SELECT * FROM academic_periods WHERE user_id=?").all(U) as Row[];
    expect(rows.map((r) => [r.title, r.start, r.end])).toEqual([
      ["Final Exams", "2026-12-14T00:00:00.000Z", "2026-12-17T00:00:00.000Z"],
    ]);
  });

  it("E-2 truncated canvas pagination keeps stored items and reports the problem", async () => {
    let truncated = false;
    stubFetch((u) => {
      const p = u.pathname;
      if (p === "/api/v1/calendar_events") {
        if (!truncated)
          return new Response(
            JSON.stringify([{ id: 5, title: "Lab", start_at: "2026-09-10T15:00:00Z", end_at: "2026-09-10T16:00:00Z" }]),
          );
        const n = Number(u.searchParams.get("page") ?? "1");
        const nu = new URL(u);
        nu.searchParams.set("page", String(n + 1));
        return new Response("[]", { headers: { Link: `<${nu}>; rel="next"` } });
      }
      return new Response("[]");
    });
    const { id } = await addCanvasAccount(db, U, { baseUrl: BASE, token: "tok-1", lookup: pub });
    const first = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(first.status).toBe("ok");
    const count = () => (db.prepare("SELECT COUNT(*) c FROM events WHERE user_id=? AND source='canvas'").get(U) as { c: number }).c;
    expect(count()).toBe(1);
    truncated = true;
    const second = await syncCanvas(db, U, id, { now: NOW, lookup: pub });
    expect(count()).toBe(1);
    expect(second.status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
  });

  const cases: [string, () => Promise<{ id: string }>, (id: string) => Promise<{ status: string }>, string][] = [
    ["canvas", () => addCanvasAccount(db, U, { baseUrl: BASE, token: "tok-1", lookup: pub }),
      (id) => syncCanvas(db, U, id, { now: NOW, lookup: pub }), "token"],
    ["ics", () => addIcsAccount(db, U, { url: ICS_URL, lookup: pub }),
      (id) => syncIcs(db, U, id, { now: NOW, lookup: pub }), "meta"],
    ["academic", () => addAcademicSource(db, U, { url: ICS_URL, lookup: pub }),
      (id) => syncAcademic(db, U, id, { now: NOW, lookup: pub }), "meta"],
  ];
  for (const [name, add, sync, how] of cases) {
    for (const mode of ["wrong key", "corrupt column"]) {
      it(`E-3 ${name} with ${mode} returns error and sets last_error without throwing`, async () => {
        stubFetch(() => new Response("[]"));
        const { id } = await add();
        if (mode === "wrong key") process.env.TOKEN_ENCRYPTION_KEY = OTHER_KEY;
        else if (how === "token") db.prepare("UPDATE linked_accounts SET access_token_enc='garbage' WHERE id=?").run(id);
        else {
          const m = JSON.parse(acct(id).meta as string);
          m.urlEnc = "garbage";
          db.prepare("UPDATE linked_accounts SET meta=? WHERE id=?").run(JSON.stringify(m), id);
        }
        await expect(sync(id)).resolves.toMatchObject({ status: "error" });
        expect(acct(id).last_error).toBeTruthy();
      });
    }
  }
});
