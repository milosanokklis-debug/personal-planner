import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addIcsAccount, syncIcs } from "@/lib/integrations/ics-source";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, string>;
const NOW = new Date("2026-09-01T12:00:00Z");
const U = "u-1";
const URL1 = "https://cal.example.org/private/demo-feedkey/basic.ics";
const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const priv = async () => [{ address: "192.168.1.9", family: 4 }];
const vev = (uid: string, sum: string, day: string) =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${sum}\r\nDTSTART:2026${day}T150000Z\r\nDTEND:2026${day}T160000Z\r\nEND:VEVENT\r\n`;
const vcal = (...e: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${e.join("")}END:VCALENDAR\r\n`;

let db: Db;
let feed: { status: number; body: string };
let fetched: string[];
function expectNoSecrets() {
  const all = JSON.stringify(db.prepare("SELECT * FROM linked_accounts").all());
  for (const s of [URL1, "demo-feedkey", "cal.example.org/private"]) expect(all).not.toContain(s);
}
const events = () => db.prepare("SELECT * FROM events WHERE user_id=? ORDER BY external_id").all(U) as Row[];
const acct = (id: string) => db.prepare("SELECT * FROM linked_accounts WHERE id=?").get(id) as Row;

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g1", "a@b.c", "N", "p", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
  fetched = [];
  feed = { status: 200, body: vcal(vev("a@x", "Alpha", "0910"), vev("b@x", "Beta", "0911")) };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    return new Response(feed.body, { status: feed.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("ICS source", () => {
  it("AC-7.3 syncs events under source ics with account-prefixed external ids", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    const res = await syncIcs(db, U, id, { now: NOW, lookup: pub });
    expect(res).toMatchObject({ status: "ok", added: 2, updated: 0, removed: 0 });
    const rows = events();
    expect(rows.map((r) => r.title)).toEqual(["Alpha", "Beta"]);
    for (const r of rows) {
      expect(r.source).toBe("ics");
      expect(r.external_id.startsWith(`${id}:`)).toBe(true);
    }
    expect(acct(id).status).toBe("active");
    expect(acct(id).last_error).toBeNull();
  });

  it("AC-7.3 rerun is idempotent and removals propagate", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    await syncIcs(db, U, id, { now: NOW, lookup: pub });
    const before = events().map((r) => r.updated_at);
    expect(await syncIcs(db, U, id, { now: NOW, lookup: pub })).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(events().map((r) => r.updated_at)).toEqual(before);
    feed.body = vcal(vev("a@x", "Alpha", "0910"));
    expect(await syncIcs(db, U, id, { now: NOW, lookup: pub })).toMatchObject({ status: "ok", removed: 1 });
    expect(events().map((r) => r.title)).toEqual(["Alpha"]);
  });

  it("AC-7.3 only touches events of its own account", async () => {
    const a = await addIcsAccount(db, U, { url: URL1, label: "A", lookup: pub });
    const b = await addIcsAccount(db, U, { url: URL1 + "?x=2", label: "B", lookup: pub });
    await syncIcs(db, U, a.id, { now: NOW, lookup: pub });
    feed.body = vcal();
    await syncIcs(db, U, b.id, { now: NOW, lookup: pub });
    expect(events()).toHaveLength(2);
  });

  it("AC-7.3 private-address refusal returns error, sets last_error, keeps events, does not throw", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    await syncIcs(db, U, id, { now: NOW, lookup: pub });
    fetched = [];
    const res = await syncIcs(db, U, id, { now: NOW, lookup: priv });
    expect(res.status).toBe("error");
    expect(fetched).toHaveLength(0);
    expect(acct(id).last_error).toBeTruthy();
    expect(events()).toHaveLength(2);
    expectNoSecrets();
  });

  it("AC-7.3 HTTP error returns error and sets last_error", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    feed = { status: 404, body: "" };
    const res = await syncIcs(db, U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("error");
    expect(acct(id).last_error).toBeTruthy();
    expectNoSecrets();
  });

  it("AC-7.3 HTTP 401 marks the account reauth", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    feed = { status: 401, body: "" };
    expect((await syncIcs(db, U, id, { now: NOW, lookup: pub })).status).toBe("error");
    expect(acct(id).status).toBe("reauth");
    expectNoSecrets();
  });

  it("AC-7.3 ignores events outside now-30d..now+365d", async () => {
    feed.body = vcal(
      `BEGIN:VEVENT\r\nUID:old@x\r\nSUMMARY:Old\r\nDTSTART:20250101T100000Z\r\nDTEND:20250101T110000Z\r\nEND:VEVENT\r\n`,
      `BEGIN:VEVENT\r\nUID:far@x\r\nSUMMARY:Far\r\nDTSTART:20280101T100000Z\r\nDTEND:20280101T110000Z\r\nEND:VEVENT\r\n`,
      vev("in@x", "In", "1001"),
    );
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    await syncIcs(db, U, id, { now: NOW, lookup: pub });
    expect(events().map((r) => r.title)).toEqual(["In"]);
  });
});

describe("ICS account validation and secrecy", () => {
  it("AC-7.5 stores the URL only encrypted (no plaintext in any column)", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1, label: "Club", lookup: pub });
    const row = acct(id);
    expect(row.provider).toBe("ics");
    expect(JSON.parse(row.meta).urlEnc).toBeTruthy();
    const all = JSON.stringify(db.prepare("SELECT * FROM linked_accounts").all());
    for (const s of [URL1, "demo-feedkey", "cal.example.org/private"]) expect(all).not.toContain(s);
  });

  it("AC-7.5 rejects http://, private hosts, and garbage before saving", async () => {
    for (const url of ["http://cal.example.org/a.ics", "https://127.0.0.1/a.ics", "https://[::1]/a.ics", "not a url", ""])
      await expect(addIcsAccount(db, U, { url, label: "x", lookup: pub })).rejects.toThrow();
    await expect(addIcsAccount(db, U, { url: URL1, label: "x", lookup: priv })).rejects.toThrow();
    expect(db.prepare("SELECT count(*) c FROM linked_accounts").get()).toEqual({ c: 0 });
  });

  it("AC-7.5 converts webcal:// to https", async () => {
    const { id } = await addIcsAccount(db, U, { url: URL1.replace("https:", "webcal:"), label: "x", lookup: pub });
    await syncIcs(db, U, id, { now: NOW, lookup: pub });
    expect(fetched[0].startsWith("https://")).toBe(true);
  });
});
