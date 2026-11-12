import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addAcademicSource, addManualPeriod, syncAcademic } from "@/lib/integrations/academic";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, string>;
const FX = join(__dirname, "fixtures/academic");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const NOW = new Date("2026-09-01T12:00:00Z");
const U = "u-1";
const URL1 = "https://registrar.example.edu/cal-demo-77/calendar.ics";
const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const priv = async () => [{ address: "10.1.2.3", family: 4 }];

let db: Db;
let feed: { status: number; body: string };
const periods = () =>
  db.prepare("SELECT * FROM academic_periods WHERE user_id=? ORDER BY start, external_id").all(U) as Row[];
const mirrored = () =>
  db.prepare("SELECT * FROM events WHERE user_id=? AND kind='academic' ORDER BY start").all(U) as Row[];
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;
const byTitle = (t: string) => periods().find((p) => p.title.toLowerCase().includes(t))!;

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g1", "a@b.c", "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
  feed = { status: 200, body: fx("calendar.ics") };
  vi.stubGlobal("fetch", async () => new Response(feed.body, { status: feed.status }));
});
afterEach(() => vi.unstubAllGlobals());

async function setup(url = URL1) {
  const { id } = await addAcademicSource(db, U, { url, lookup: pub });
  return id;
}

describe("academic ICS", () => {
  it("AC-7.4 stores an ics provider row flagged meta.kind=academic", async () => {
    const id = await setup();
    const row = acct(id);
    expect(row.provider).toBe("ics");
    expect(JSON.parse(row.meta).kind).toBe("academic");
    expect(JSON.parse(row.meta).urlEnc).toBeTruthy();
  });

  it("AC-7.4 classifies term/break/holiday/finals and ignores unrelated events", async () => {
    const id = await setup();
    const res = await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("ok");
    expect(periods().map((p) => p.kind).sort()).toEqual(["break", "finals", "holiday", "term"]);
    expect(byTitle("fall").kind).toBe("term");
    expect(byTitle("thanksgiving").kind).toBe("break");
    expect(byTitle("labor").kind).toBe("holiday");
    expect(byTitle("final").kind).toBe("finals");
    for (const p of periods()) {
      expect(p.source).toBe("ics");
      expect(p.external_id.startsWith(`${id}:`)).toBe(true);
      expect(p.linked_account_id).toBe(id);
    }
  });

  it("AC-7.4 all-day contract: start T00:00:00.000Z, end exclusive", async () => {
    await syncAcademic(db, U, await setup(), { now: NOW, lookup: pub });
    const t = byTitle("thanksgiving");
    expect(t.start).toBe("2026-11-25T00:00:00.000Z");
    expect(t.end).toBe("2026-11-30T00:00:00.000Z");
    const term = byTitle("fall");
    expect(term.start).toBe("2026-08-26T00:00:00.000Z");
    expect(term.end).toBe("2026-12-14T00:00:00.000Z");
  });

  it("AC-7.4 mirrors each period as an all-day academic event", async () => {
    await syncAcademic(db, U, await setup(), { now: NOW, lookup: pub });
    const m = mirrored();
    expect(m).toHaveLength(4);
    for (const e of m) expect(e.all_day).toBe(1);
    expect(m.map((e) => e.start)).toContain("2026-11-25T00:00:00.000Z");
  });

  it("AC-7.4 rerun is idempotent; periods dropped from the feed are removed with their events", async () => {
    const id = await setup();
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    const before = periods().map((p) => p.updated_at);
    expect(await syncAcademic(db, U, id, { now: NOW, lookup: pub })).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(periods().map((p) => p.updated_at)).toEqual(before);
    feed.body = feed.body.replace(/BEGIN:VEVENT\r?\nUID:break-thanks[\s\S]*?END:VEVENT\r?\n/, "");
    expect(await syncAcademic(db, U, id, { now: NOW, lookup: pub })).toMatchObject({ status: "ok", removed: 1 });
    expect(periods()).toHaveLength(3);
    expect(mirrored()).toHaveLength(3);
  });

  it("AC-7.4 refusal / HTTP error sets last_error and does not throw", async () => {
    const id = await setup();
    expect((await syncAcademic(db, U, id, { now: NOW, lookup: priv })).status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
    feed = { status: 404, body: "" };
    expect((await syncAcademic(db, U, id, { now: NOW, lookup: pub })).status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
  });
});

describe("academic HTML page", () => {
  it("AC-7.4 parses 'Aug 26 – Dec 13, 2026' and 'Nov 25-29' ranges with keywords", async () => {
    feed.body = fx("calendar.html");
    await syncAcademic(db, U, await setup("https://registrar.example.edu/calendar"), { now: NOW, lookup: pub });
    const t = byTitle("fall");
    expect(t.kind).toBe("term");
    expect(t.start).toBe("2026-08-26T00:00:00.000Z");
    expect(t.end).toBe("2026-12-14T00:00:00.000Z");
    const b = byTitle("thanksgiving");
    expect(b.kind).toBe("break");
    expect(b.start).toBe("2026-11-25T00:00:00.000Z");
    expect(b.end).toBe("2026-11-30T00:00:00.000Z");
    const h = byTitle("labor");
    expect(h.kind).toBe("holiday");
    expect(h.start).toBe("2026-09-07T00:00:00.000Z");
    expect(h.end).toBe("2026-09-08T00:00:00.000Z");
    const f = byTitle("final");
    expect(f.kind).toBe("finals");
    expect(f.end).toBe("2026-12-14T00:00:00.000Z");
    expect(periods().some((p) => p.title.toLowerCase().includes("tour"))).toBe(false);
    expect(mirrored()).toHaveLength(4);
  });
});

describe("manual periods", () => {
  it("AC-7.4 addManualPeriod stores source manual and mirrors an all-day event", async () => {
    await addManualPeriod(db, U, { kind: "break", title: "Reading Week", start: "2026-10-12", end: "2026-10-17" });
    const p = periods()[0];
    expect(p).toMatchObject({ source: "manual", kind: "break", title: "Reading Week", linked_account_id: null });
    expect(p.start).toBe("2026-10-12T00:00:00.000Z");
    expect(p.end).toBe("2026-10-17T00:00:00.000Z");
    expect(mirrored()).toHaveLength(1);
  });

  it("AC-7.4 manual periods survive resync, including when the feed empties", async () => {
    await addManualPeriod(db, U, { kind: "holiday", title: "Founders Day", start: "2026-10-01", end: "2026-10-02" });
    const id = await setup();
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    feed.body = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";
    await syncAcademic(db, U, id, { now: NOW, lookup: pub });
    expect(periods().map((p) => p.source)).toEqual(["manual"]);
    expect(mirrored()).toHaveLength(1);
  });
});

describe("academic source validation and secrecy", () => {
  it("AC-7.5 rejects http://, private hosts and garbage before saving", async () => {
    for (const url of ["http://registrar.example.edu/c.ics", "https://169.254.169.254/c.ics", "nope", ""])
      await expect(addAcademicSource(db, U, { url, lookup: pub })).rejects.toThrow();
    await expect(addAcademicSource(db, U, { url: URL1, lookup: priv })).rejects.toThrow();
    expect(db.prepare("SELECT count(*) c FROM linked_accounts").get()).toEqual({ c: 0 });
  });

  it("AC-7.5 no plaintext URL in any linked_accounts column", async () => {
    await setup();
    const all = JSON.stringify(db.prepare("SELECT * FROM linked_accounts").all());
    for (const s of [URL1, "cal-demo-77", "registrar.example.edu/cal-demo-77"]) expect(all).not.toContain(s);
  });
});
