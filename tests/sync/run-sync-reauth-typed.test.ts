import { describe, expect, it } from "vitest";
import { DECRYPT_REASON, TokenFailureError } from "@/lib/integrations/errors";

describe("typed reauth errors", () => {
  it("token failures need reauth only for invalid_grant, no_refresh_token or decrypt", () => {
    expect(new TokenFailureError("m", "invalid_grant").needsReauth).toBe(true);
    expect(new TokenFailureError("m", "no_refresh_token").needsReauth).toBe(true);
    expect(new TokenFailureError("m", DECRYPT_REASON).needsReauth).toBe(true);
    expect(new TokenFailureError("m", "refresh_failed").needsReauth).toBe(false);
  });
});

import { afterEach, beforeEach, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addIcsAccount } from "@/lib/integrations/ics-source";
import { runSync } from "@/lib/integrations";

describe("runSync reauth decision", () => {
  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("an unrelated error whose message contains 'decrypt' does not mark reauth", async () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES('u','g','u@example.com','N','p','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')").run();
    const a = await addIcsAccount(db, "u", { url: "https://93.184.216.35/x.ics", label: "L" });
    vi.stubGlobal("fetch", async () => {
      throw new Error("could not decrypt the planet");
    });
    const r = await runSync({ id: "u", email: "u@example.com" }, { runId: "r", trigger: "manual", now: new Date("2026-03-10T12:00:00Z"), db });
    expect(r.status).toBe("error");
    const row = db.prepare("SELECT status FROM linked_accounts WHERE id=?").get(a.id) as { status: string };
    expect(row.status).toBe("error");
  });
});

describe("review fixes", () => {
  it("ics loadAccount rethrows a missing-key error instead of wrapping it as DecryptError", async () => {
    const { encrypt } = await import("@/lib/crypto");
    const { loadAccount } = await import("@/lib/integrations/ics-source");
    const { DecryptError } = await import("@/lib/integrations/errors");
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES('u','g','u@example.com','N','p','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')").run();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,access_token_enc,meta,status) VALUES('a','u','canvas','a',?,'{}','active')").run(encrypt("tok"));
    delete process.env.TOKEN_ENCRYPTION_KEY;
    let err: unknown;
    try {
      loadAccount(db, "u", "a", "canvas");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err instanceof DecryptError).toBe(false);
    db.prepare("UPDATE linked_accounts SET access_token_enc='garbage' WHERE id='a'").run();
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    expect(() => loadAccount(db, "u", "a", "canvas")).toThrow(DecryptError);
  });
});
