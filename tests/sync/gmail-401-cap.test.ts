process.env.DATABASE_PATH = ":memory:";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/crypto";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const A = "g1";
const NOW = new Date("2026-03-10T12:00:00.000Z");
const FX = join(__dirname, "fixtures/google/gmail");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");

let m2Gets = 0;
const json = (b: string, status = 200) => new Response(b, { status, headers: { "content-type": "application/json", "retry-after": "0" } });

beforeEach(() => {
  const d = getDb();
  migrate(d);
  for (const t of ["email_items", "linked_accounts", "users"]) d.prepare(`DELETE FROM ${t}`).run();
  d.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  d.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(A, U, "google", "sub-g1", "a@gmail.com", encrypt("tok-access"), encrypt("tok-refresh"), new Date(Date.now() + 3_600_000).toISOString(), "{}");
  m2Gets = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/token") return json(JSON.stringify({ access_token: "tok-fresh", expires_in: 3600 }));
    if (u.pathname.endsWith("/profile")) return json(fx("profile.json"));
    if (u.pathname.endsWith("/messages")) return json(fx(u.searchParams.get("pageToken") ? "list-page2.json" : "list-page1.json"));
    const m = u.pathname.match(/\/messages\/([^/]+)$/);
    if (m && m[1] === "m2") {
      m2Gets++;
      return json(JSON.stringify({ error: { code: 401 } }), 401);
    }
    return m ? json(fx(`message-${m[1]}.json`)) : json("{}", 404);
  });
});
afterEach(() => vi.unstubAllGlobals());

const meta = () => JSON.parse((getDb().prepare("SELECT meta FROM linked_accounts WHERE id=?").get(A) as { meta: string }).meta);

describe("gmail persistent 401 is an account problem, not a per-message failure", () => {
  it("never counted in failedMessages, never skipped, cursor never advances", async () => {
    const { syncGmail, GmailSyncError } = await import("@/lib/integrations/google/gmail");
    for (let run = 1; run <= 4; run++) {
      const before = m2Gets;
      await expect(syncGmail(getDb(), U, A, { now: NOW })).rejects.toBeInstanceOf(GmailSyncError);
      expect(m2Gets, `run ${run} attempted m2`).toBeGreaterThan(before);
      expect((meta().failedMessages ?? {}).m2, `run ${run} failedMessages`).toBeUndefined();
      expect(meta().historyId).toBeUndefined();
    }
  });
});
