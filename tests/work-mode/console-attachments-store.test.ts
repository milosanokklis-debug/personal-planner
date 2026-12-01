import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const DIR = mkdtempSync(join(tmpdir(), "consoleattach-"));
process.env.DATABASE_PATH = join(DIR, "t.db");

import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments/shared";
import { AttachmentError, fileResponse, getAttachment, saveAttachment, validateWhere } from "@/lib/attachments/store";
import { MIGRATIONS_DIR, migrate, openDb, type Db } from "@/lib/db";

const NEW_MIGRATION = "ops-0009-attachments-console-scope.sql";
const CON = { scope: "console", project: null } as const;
const C = { scope: "concierge", project: null } as const;
const bytes = (...b: number[]) => new Uint8Array(b);
let db: Db;

beforeAll(() => {
  db = openDb(process.env.DATABASE_PATH!);
  migrate(db);
});
afterAll(() => db.close());
beforeEach(() => {
  db.prepare("DELETE FROM ops_attachments").run();
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
});

describe("console scope: any file type", () => {
  it("stores run.sh, a.exe and x.html as octet-stream and serves them as downloads", async () => {
    for (const name of ["run.sh", "a.exe", "x.html"]) {
      const a = saveAttachment(db, "u1", { name, bytes: bytes(0x4d, 0x5a, 0, 1, 2) }, CON);
      expect(a.mime).toBe("application/octet-stream");
      const res = fileResponse(getAttachment(db, "u1", a.id)!);
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("keeps the allowlist mime when the bytes match it", () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1);
    expect(saveAttachment(db, "u1", { name: "p.png", bytes: png }, CON).mime).toBe("image/png");
    expect(saveAttachment(db, "u1", { name: "fake.png", bytes: bytes(1, 2) }, CON).mime).toBe("application/octet-stream");
  });

  it("the concierge still refuses x.html (415)", () => {
    expect(() => saveAttachment(db, "u1", { name: "x.html", bytes: bytes(0x3c, 0x68) }, C)).toThrow(expect.objectContaining({ status: 415 }));
  });

  it("rejects an empty file and one over 5 MB (413)", () => {
    expect(() => saveAttachment(db, "u1", { name: "e.bin", bytes: new Uint8Array() }, CON)).toThrow(AttachmentError);
    expect(() => saveAttachment(db, "u1", { name: "big.bin", bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1) }, CON)).toThrow(expect.objectContaining({ status: 413 }));
  });

  it("validateWhere accepts console without a project and refuses one with a project", () => {
    expect(validateWhere("console", null)).toEqual({ ok: true, value: CON });
    expect(validateWhere("console", "o/r").ok).toBe(false);
  });
});

describe(NEW_MIGRATION, () => {
  it("keeps existing attachment rows and their job links, and is safe to run again", () => {
    const old = mkdtempSync(join(tmpdir(), "oldmig-"));
    cpSync(MIGRATIONS_DIR, old, { recursive: true });
    rmSync(join(old, NEW_MIGRATION), { force: true });
    const m = openDb(":memory:");
    migrate(m, old);
    m.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','u1@x.test')").run();
    m.prepare("INSERT INTO ops_attachments(id,user_id,scope,project,message_id,name,mime,size,sha256) VALUES('a1','u1','project','o/r','m1','a.pdf','application/pdf',3,'h')").run();
    m.prepare("INSERT INTO ops_attachment_jobs(attachment_id,job_id) VALUES('a1','job1')").run();
    migrate(m);
    migrate(m);
    expect(m.prepare("SELECT id, scope, project, message_id FROM ops_attachments").all()).toEqual([{ id: "a1", scope: "project", project: "o/r", message_id: "m1" }]);
    expect(m.prepare("SELECT attachment_id, job_id FROM ops_attachment_jobs").all()).toEqual([{ attachment_id: "a1", job_id: "job1" }]);
    m.prepare("INSERT INTO ops_attachments(id,user_id,scope,name,mime,size,sha256) VALUES('a2','u1','console','b','c',1,'d')").run();
    expect(() => m.prepare("INSERT INTO ops_attachments(id,user_id,scope,project,name,mime,size,sha256) VALUES('a3','u1','console','o/r','b','c',1,'d')").run()).toThrow();
    m.prepare("DELETE FROM ops_attachments WHERE id='a1'").run();
    expect(m.prepare("SELECT count(*) AS n FROM ops_attachment_jobs").get()).toEqual({ n: 0 });
    expect(m.pragma("foreign_key_check")).toEqual([]);
    m.close();
    rmSync(old, { recursive: true, force: true });
  });
});
