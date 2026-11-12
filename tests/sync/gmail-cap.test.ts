import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { syncGmail } from "@/lib/integrations/google/gmail";

type Db = ReturnType<typeof openDb>;
const FX = join(__dirname, "fixtures/google/gmail");
const fx = (n: string) => readFileSync(join(FX, n), "utf8");
const U = "u-1";
const ACC = "acc-1";
const EMAIL = "alex.rivera@example.com";
const NOW = new Date("2026-03-08T12:00:00.000Z");

let db: Db;
let bad: { id: string; status: number; body?: string } | null;
let bad2: { id: string; status: number } | null;

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g-1", EMAIL, "Alex", "p", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,'google',?,?,?,?,?,'active')",
  ).run(ACC, U, "sub-1", EMAIL, encrypt("at"), encrypt("rt"), "2099-01-01T00:00:00.000Z");
  bad = null;
  bad2 = null;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const json = (b: string, status = 200) => new Response(b, { status, headers: { "content-type": "application/json", "retry-after": "0" } });
    if (u.pathname.endsWith("/messages")) return json(fx(u.searchParams.get("pageToken") ? "list-page2.json" : "list-page1.json"));
    if (u.pathname.endsWith("/profile")) return json(fx("profile.json"));
    const m = u.pathname.match(/\/messages\/([^/]+)$/);
    if (m && bad && m[1] === bad.id) return json(bad.body ?? "{}", bad.status);
    if (m && bad2 && m[1] === bad2.id) return json("{}", bad2.status);
    return m ? json(fx(`message-${m[1]}.json`)) : json("{}", 404);
  });
});
afterEach(() => vi.unstubAllGlobals());

const meta = () => JSON.parse((db.prepare("SELECT meta FROM linked_accounts WHERE id=?").get(ACC) as { meta: string }).meta);
const ids = () => (db.prepare("SELECT message_id FROM email_items ORDER BY message_id").all() as { message_id: string }[]).map((r) => r.message_id);


const RL = (r: string) => JSON.stringify({ error: { code: 403, errors: [{ reason: r }], status: "RESOURCE_EXHAUSTED" } });
const failedOf = (m: string) => (meta().failedMessages ?? {})[m];

async function transientRuns(status: number, body?: string) {
  bad = { id: "m2", status, body };
  for (let i = 0; i < 4; i++) {
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    expect(failedOf("m2")).toBeUndefined();
    expect(meta().historyId).toBeUndefined();
  }
  bad = null;
  await syncGmail(db, U, ACC, { now: NOW });
  expect(ids()).toContain("m2");
  expect(meta().historyId).toBe("6000");
}

describe("gmail transient failures are never capped", () => {
  for (const s of [429, 500, 503, 408])
    it(`GC-1 status ${s} is transient: never counted, never skipped`, async () => {
      await transientRuns(s);
    });

  for (const r of ["rateLimitExceeded", "userRateLimitExceeded"])
    it(`GC-2 403 ${r} is transient`, async () => {
      await transientRuns(403, RL(r));
    });

  for (const [name, status, body] of [["403 forbidden", 403, JSON.stringify({ error: { code: 403, errors: [{ reason: "forbidden" }] } })], ["400", 400, "{}"]] as const)
    it(`GC-2 ${name} stays permanent: skipped on 3rd run`, async () => {
      bad = { id: "m2", status, body };
      await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
      await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
      await expect(syncGmail(db, U, ACC, { now: NOW })).resolves.toBeDefined();
      expect(ids()).toEqual(["m1", "m3"]);
    });

  it("GC-3 capped id survives other failures and does not restart its count", async () => {
    bad = { id: "m2", status: 403, body: JSON.stringify({ error: { code: 403, errors: [{ reason: "forbidden" }] } }) };
    bad2 = { id: "m3", status: 503 };
    for (let i = 0; i < 3; i++) await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toBeDefined();
    expect(failedOf("m2")).toBeGreaterThanOrEqual(3);
    await expect(syncGmail(db, U, ACC, { now: NOW })).rejects.toMatchObject({ failed: 1 });
    expect(failedOf("m2")).toBeGreaterThanOrEqual(3);
    bad2 = null;
    await syncGmail(db, U, ACC, { now: NOW });
    expect(meta().historyId).toBe("6000");
    expect(ids()).not.toContain("m2");
    expect(ids()).toContain("m3");
  });
});
