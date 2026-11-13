// Seeds a scratch DB with a realistic student week (classes, part-time work goal, Canvas assignments,
// a locked Friday shift from an assistant action, no gym goal, no profile) and a logged-in session.
// Run: DATABASE_PATH=/tmp/x/planner.db node --experimental-strip-types tests/fixtures/full-schedule-seed.ts
// Then start the dev server with the same DATABASE_PATH and ALLOWED_EMAILS=test@example.test,
// and send the printed SESSION_COOKIE as the cookie named `session`.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
import { openDb, migrate, upsertEvent } from "../../src/lib/db/index.ts";
import {
  etToIso,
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
db.prepare("DELETE FROM users WHERE email = ?").run(email);
db.prepare("INSERT INTO users(id,google_sub,email,name) VALUES(?,?,?,?)").run(userId, `fake-sub-${userId}`, email, "Test User");
db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES(?,?,?)").run(randomUUID(), userId, "America/New_York");

// Mirrors createSession in src/lib/auth/session.ts (not imported: it pulls in next/headers).
const token = randomBytes(32).toString("base64url");
const now = Date.now();
db.prepare(
  "INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,user_agent,last_seen_at) VALUES(?,?,?,?,?,?)",
).run(randomUUID(), userId, createHash("sha256").update(token).digest("hex"), new Date(now + 30 * 86_400_000).toISOString(), "fixture", new Date(now).toISOString());

const acct = { g: randomUUID(), cv: randomUUID() };
db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(acct.g, userId, "google", "g-ext", "student@example.test");
db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(acct.cv, userId, "canvas", "cv-ext", "student@school.example.test");
const calG = randomUUID();
const calCv = randomUUID();
db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,color) VALUES(?,?,?,?,?,?)").run(calG, userId, acct.g, "classes@example.test", "Classes", "#3b82f6");
db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,color) VALUES(?,?,?,?,?,?)").run(calCv, userId, acct.cv, "canvas@example.test", "Canvas", "#ef4444");

type Ev = [source: "google" | "canvas", kind: "event" | "assignment", title: string, start: string, end: string];
const evs: Ev[] = [];
const cls = (d: string, specs: [string, string, string][]) => specs.forEach(([t, a, b]) => evs.push(["google", "event", t, `${d} ${a}`, `${d} ${b}`]));
// Thu 12 today
cls("2026-11-12", [["CS 301 Algorithms", "10:00", "11:15"], ["MATH 240 Linear Algebra", "13:00", "14:15"]]);
// Fri 13
cls("2026-11-13", [["PHYS 201 Lecture", "09:00", "10:15"], ["CS 301 Algorithms", "10:30", "11:45"]]);
// Mon 16, Tue 17, Wed 18
cls("2026-11-16", [["PHYS 201 Lecture", "09:00", "10:15"], ["CS 301 Algorithms", "10:30", "11:45"], ["MATH 240 Linear Algebra", "13:00", "14:15"]]);
cls("2026-11-17", [["ENGL 110 Seminar", "11:00", "12:15"], ["PHYS 201 Lab", "14:00", "16:50"]]);
cls("2026-11-18", [["PHYS 201 Lecture", "09:00", "10:15"], ["CS 301 Algorithms", "10:30", "11:45"], ["MATH 240 Linear Algebra", "13:00", "14:15"]]);
evs.push(["canvas", "assignment", "Problem set 8 (CS 301)", "2026-11-13 23:59", "2026-11-13 23:59"]);
evs.push(["canvas", "assignment", "Lab report 5 (PHYS 201)", "2026-11-15 23:59", "2026-11-15 23:59"]);
evs.forEach(([source, kind, title, start, end], i) => {
  const externalId = `fixture:fs-${i}`;
  upsertEvent(db, {
    id: randomUUID(), user_id: userId, source, external_id: externalId, calendar_id: source === "canvas" ? calCv : calG,
    title, start: etToIso(start), end: etToIso(end), all_day: 0, raw: JSON.stringify({ fixture: true }),
  });
  db.prepare("UPDATE events SET kind = ? WHERE user_id = ? AND source = ? AND external_id = ?").run(kind, userId, source, externalId);
});

// Part-time work goal with preferred times. No gym goal, no profile row (defaults apply).
db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,preferred_times,priority) VALUES(?,?,?,?,?,?,?,?)").run(
  randomUUID(), userId, "work", "Campus library job", 180, "2x/week", "afternoons", 2,
);

// Manual todos: one with no estimate (due Sunday), one with no due date.
db.prepare("INSERT INTO todos(id,user_id,title,due,due_at) VALUES(?,?,?,?,?)").run(randomUUID(), userId, "Email advisor about spring courses", etToIso("2026-11-15 17:00"), etToIso("2026-11-15 17:00"));
db.prepare("INSERT INTO todos(id,user_id,title,estimate_min) VALUES(?,?,?,?)").run(randomUUID(), userId, "Clean out apartment fridge", 20);

// Assistant exchange: the user's Friday shift, applied as add_fixed_commitment, plus its locked session.
const shiftStart = etToIso("2026-11-13 16:00");
const shiftEnd = etToIso("2026-11-13 21:00");
db.prepare(
  `INSERT INTO planned_sessions(id,user_id,title,"start","end",locked,source,category) VALUES(?,?,?,?,?,1,'user','fixed')`,
).run(randomUUID(), userId, "Work shift", shiftStart, shiftEnd);
const ins = db.prepare("INSERT INTO assistant_messages(id,user_id,role,content,actions,created_at) VALUES(?,?,?,?,?,?)");
ins.run(randomUUID(), userId, "user", "I have a shift Friday 4\u20139", null, new Date(now - 60_000).toISOString());
ins.run(
  randomUUID(), userId, "assistant",
  "Got it. I blocked Friday 4:00-9:00 PM for your shift and replanned around it.",
  JSON.stringify({ applied: ['Added "Work shift"'], rejected: [] }),
  new Date(now - 59_000).toISOString(),
);

const count = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n;
console.log(`events: ${count("SELECT COUNT(*) n FROM events WHERE user_id=?")}, goals: ${count("SELECT COUNT(*) n FROM goals WHERE user_id=?")}, todos: ${count("SELECT COUNT(*) n FROM todos WHERE user_id=?")}`);
console.log(`SESSION_COOKIE=${token}`);
console.log("Dev server needs ALLOWED_EMAILS=test@example.test; send the cookie as `session`.");
db.close();
