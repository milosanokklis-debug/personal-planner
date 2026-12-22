import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const DIR = mkdtempSync(join(tmpdir(), "agentimg-"));
process.env.DATABASE_PATH = join(DIR, "t.db");

import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments/shared";
import * as store from "@/lib/attachments/store";
import { MIGRATIONS_DIR, migrate, openDb, type Db } from "@/lib/db";

const text = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);
const WEBP = text("RIFF1234WEBPVP8 ");
const TARGET = "console:work";
const NOW = new Date("2026-12-10T12:00:00.000Z");
const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
let db: Db;
const save = (name: string, bytes: Uint8Array, caption: string | null = null, target = TARGET, now = NOW) =>
  store.saveAgentImage(db, "u1", { name, bytes, caption }, target, now);
const count = () => (db.prepare("SELECT count(*) AS n FROM ops_attachments").get() as { n: number }).n;
const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { status?: number }).status;
  }
  return "stored";
};

beforeAll(() => {
  db = openDb(process.env.DATABASE_PATH!);
  migrate(db);
});
afterAll(() => {
  db.close();
  rmSync(DIR, { recursive: true, force: true });
});
beforeEach(() => {
  db.prepare("DELETE FROM users").run();
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `s-${u}`, `${u}@x.test`);
});

describe("saveAgentImage", () => {
  it("stores PNG, JPEG and WebP with the caption, the type of the bytes and its extension", () => {
    for (const [name, bytes, stored, mime] of [["a.png", PNG, "a.png", "image/png"], ["b.html", JPEG, "b.jpg", "image/jpeg"], ["c", WEBP, "c.webp", "image/webp"]] as const) {
      const a = save(name, bytes, "Before and after");
      expect(a).toMatchObject({ name: stored, mime, size: bytes.byteLength, caption: "Before and after" });
      const got = store.getAttachment(db, "u1", a.id)!;
      expect(new Uint8Array(got.bytes)).toEqual(bytes);
      expect(store.fileResponse(got).headers.get("content-type")).toBe(mime);
    }
  });

  it("refuses GIF, SVG, HTML, HTML named .png, an empty file and 5 MB + 1 byte, and stores nothing", () => {
    const html = text("<html><script>1</script></html>");
    expect(refusal(() => save("a.gif", text("GIF89a123")))).toBe(415);
    expect(refusal(() => save("a.svg", text("<svg xmlns='http://www.w3.org/2000/svg'/>")))).toBe(415);
    expect(refusal(() => save("a.html", html))).toBe(415);
    expect(refusal(() => save("a.png", html))).toBe(415);
    expect(refusal(() => save("a.png", new Uint8Array(0)))).toBe(400);
    const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    big.set(PNG);
    expect(refusal(() => save("a.png", big))).toBe(413);
    expect(count()).toBe(0);
  });

  it("removes control characters from a caption and refuses one over 300 characters", () => {
    expect(save("a.png", PNG, "  one\ntwo\u0000\u202e  ").caption).toBe("one two");
    expect(save("a.png", PNG, "x".repeat(300)).caption).toHaveLength(300);
    expect(refusal(() => save("a.png", PNG, "x".repeat(301)))).toBe(400);
  });

  it("refuses the 101st image of a target within 24 hours; another target and the next day are free", () => {
    for (let i = 0; i < 100; i++) save(`${i}.png`, PNG);
    expect(refusal(() => save("a.png", PNG))).toBe(429);
    expect(refusal(() => save("a.png", PNG, null, "job:j1"))).toBe("stored");
    expect(refusal(() => save("a.png", PNG, null, TARGET, later(25)))).toBe("stored");
  });
});

describe("confirmAgentImages", () => {
  it("an unconfirmed image is swept after a day, a confirmed one stays", () => {
    const [kept, lost] = [save("a.png", PNG), save("b.png", PNG)];
    store.confirmAgentImages(db, "u1", [kept.id], TARGET);
    store.sweepAttachments(db, later(25));
    expect(store.getAttachment(db, "u1", kept.id)).not.toBeNull();
    expect(store.getAttachment(db, "u1", lost.id)).toBeNull();
    expect(existsSync(join(DIR, "attachments", "u1", lost.id))).toBe(false);
  });

  it("is all or nothing, and a repeat is a no-op", () => {
    const mine = save("a.png", PNG);
    const other = save("b.png", PNG, null, "console:hub");
    const owner = store.saveAttachment(db, "u1", { name: "o.png", bytes: PNG }, store.CONSOLE_WHERE, NOW);
    for (const id of [other.id, owner.id, "0".repeat(32)]) expect(refusal(() => store.confirmAgentImages(db, "u1", [mine.id, id], TARGET))).toBe(404);
    expect(db.prepare("SELECT 1 FROM ops_attachments WHERE message_id IS NOT NULL").all()).toEqual([]);
    store.confirmAgentImages(db, "u1", [mine.id], TARGET);
    store.confirmAgentImages(db, "u1", [mine.id], TARGET);
  });
});

describe("an agent image is not an owner upload", () => {
  it("cannot be sent as one, and the machine reads never return it", () => {
    const a = save("a.png", PNG, null, "job:j1");
    expect(refusal(() => store.sendable(db, "u1", [a.id], store.CONSOLE_WHERE))).toBe(404);
    expect(refusal(() => store.linkToJob(db, "u1", [a.id], "j1", "job:j1:3"))).toBe(404);
    store.confirmAgentImages(db, "u1", [a.id], "job:j1");
    expect(store.jobAttachments(db, "u1", "j1")).toEqual([]);
    expect(store.getJobAttachment(db, "u1", "j1", a.id)).toBeNull();
    expect(store.linkJobs(db, "u1", [{ attachment_id: a.id, job_id: "j1" }], store.CONSOLE_WHERE)).toBe(0);
  });
});

describe("ops-0010-agent-images.sql", () => {
  it("keeps existing rows", () => {
    const old = mkdtempSync(join(tmpdir(), "oldmig-"));
    cpSync(MIGRATIONS_DIR, old, { recursive: true });
    rmSync(join(old, "ops-0010-agent-images.sql"));
    const m = openDb(":memory:");
    migrate(m, old);
    m.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','u1@x.test')").run();
    m.prepare("INSERT INTO ops_attachments(id,user_id,scope,message_id,name,mime,size,sha256) VALUES('a1','u1','console','work:3','a.png','image/png',3,'h')").run();
    migrate(m);
    expect(m.prepare("SELECT id, scope, message_id, caption, agent_target FROM ops_attachments").all())
      .toEqual([{ id: "a1", scope: "console", message_id: "work:3", caption: null, agent_target: null }]);
    m.close();
    rmSync(old, { recursive: true, force: true });
  });
});
