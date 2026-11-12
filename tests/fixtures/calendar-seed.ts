// Seeds a scratch DB with the busy-week fixture and a logged-in session.
// Run: DATABASE_PATH=/tmp/x/planner.db node --experimental-strip-types tests/fixtures/calendar-seed.ts
// Then start the dev server with the same DATABASE_PATH and ALLOWED_EMAILS=test@example.test,
// and send the printed SESSION_COOKIE as the cookie named `session`.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
import { openDb, migrate, upsertEvent } from "../../src/lib/db/index.ts";
import {
  accounts,
  calendars,
  buildEvents,
  buildSessions,
  todos,
  etToIso,
  FIXTURE_TODAY,
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
} from "./calendar-busy-week.ts";

const EMAIL = "test@example.test";
const fail = (msg: string): never => {
  console.error(`refusing to seed: ${msg}`);
  process.exit(1);
};

/** realpath of the nearest existing ancestor, with the not-yet-existing tail re-appended. */
function realish(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    tail.unshift(basename(cur));
    cur = dirname(cur);
  }
  return join(realpathSync(cur), ...tail);
}

const raw = process.env.DATABASE_PATH;
if (!raw || raw === ":memory:") fail("DATABASE_PATH must be a file path");
const dbPath = realish(raw as string);
const dataDir = realish(fileURLToPath(new URL("../../data", import.meta.url)));
const rel = relative(dataDir, dbPath);
if (rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"))) fail(`${dbPath} is inside the repo data dir`);

mkdirSync(dirname(dbPath), { recursive: true });
const existed = existsSync(dbPath);
const db = openDb(dbPath);
migrate(db);
if (existed) {
  const other = db.prepare("SELECT COUNT(*) n FROM users WHERE email <> ?").get(EMAIL) as { n: number };
  if (other.n > 0) fail(`${dbPath} holds other users`);
}

const userId = randomUUID();
const email = EMAIL;
db.prepare("DELETE FROM users WHERE email = ?").run(email); // cascades; fresh fixture each run
db.prepare("INSERT INTO users(id,google_sub,email,name) VALUES(?,?,?,?)").run(userId, `fake-sub-${userId}`, email, "Test User");
db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES(?,?,?)").run(randomUUID(), userId, "America/New_York");

// Mirrors createSession in src/lib/auth/session.ts (not imported: it pulls in next/headers).
const token = randomBytes(32).toString("base64url");
const now = Date.now();
db.prepare(
  "INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at,user_agent,last_seen_at) VALUES(?,?,?,?,?,?,?)",
).run(
  randomUUID(),
  userId,
  createHash("sha256").update(token).digest("hex"),
  new Date(now + 30 * 86_400_000).toISOString(),
  new Date(now).toISOString(),
  "fixture",
  new Date(now).toISOString(),
);

const acctId: Record<string, string> = {};
for (const a of accounts) {
  acctId[a.key] = randomUUID();
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(
    acctId[a.key],
    userId,
    a.provider,
    `${a.key}-ext`,
    a.email,
  );
}
const calId: Record<string, string> = {};
for (const c of calendars) {
  calId[c.key] = randomUUID();
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,color) VALUES(?,?,?,?,?,?)").run(
    calId[c.key],
    userId,
    acctId[c.account],
    `${c.key}@example.test`,
    c.name,
    c.color,
  );
}

for (const e of buildEvents()) {
  const externalId = `fixture:${e.key}`;
  upsertEvent(db, {
    id: randomUUID(),
    user_id: userId,
    source: e.source,
    external_id: externalId,
    calendar_id: calId[e.calendar],
    title: e.title,
    start: e.start,
    end: e.end,
    all_day: e.all_day,
    raw: e.raw,
  });
  // kind is not part of EventInput; set it directly.
  db.prepare("UPDATE events SET kind = ? WHERE user_id = ? AND source = ? AND external_id = ?").run(
    e.kind,
    userId,
    e.source,
    externalId,
  );
}

const sessId: Record<string, string> = {};
for (const s of buildSessions()) {
  sessId[s.key] = randomUUID();
  db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source) VALUES(?,?,?,?,?,?,?)').run(
    sessId[s.key],
    userId,
    s.title,
    s.start,
    s.end,
    "planned",
    "user",
  );
}
for (const t of todos) {
  db.prepare("INSERT INTO todos(id,user_id,session_id,title,priority,due) VALUES(?,?,?,?,?,?)").run(
    randomUUID(),
    userId,
    t.session ? sessId[t.session] : null,
    t.title,
    t.priority ?? null,
    t.session ? null : FIXTURE_TODAY,
  );
}

const count = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n;
const dayStart = etToIso(`${FIXTURE_TODAY} 00:00`);
const dayEnd = etToIso(`${FIXTURE_TODAY} 23:59`);
const todaySessions = db
  .prepare('SELECT COUNT(*) n FROM planned_sessions WHERE user_id=? AND "start">=? AND "start"<=?')
  .get(userId, dayStart, dayEnd) as { n: number };
console.log(`events total: ${count("SELECT COUNT(*) n FROM events WHERE user_id=?")}`);
console.log(`distinct calendars: ${count("SELECT COUNT(DISTINCT calendar_id) n FROM events WHERE user_id=?")}`);
console.log(`zero-length assignments: ${count(`SELECT COUNT(*) n FROM events WHERE user_id=? AND kind='assignment' AND "start"="end"`)}`);
console.log(
  `midnight-crossers: ${count(`SELECT COUNT(*) n FROM events WHERE user_id=? AND all_day=0 AND "start"<"end" AND date("start",'-5 hours') <> date("end",'-5 hours','-1 second')`)}`,
);
console.log(`today's sessions: ${todaySessions.n}`);
console.log(`todos: ${count("SELECT COUNT(*) n FROM todos WHERE user_id=?")} (${count("SELECT COUNT(*) n FROM todos WHERE user_id=? AND session_id IS NOT NULL")} with session)`);
console.log(`SESSION_COOKIE=${token}`);
console.log("Dev server needs ALLOWED_EMAILS=test@example.test; send the cookie as `session`.");
db.close();
