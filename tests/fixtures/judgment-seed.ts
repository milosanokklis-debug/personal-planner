// Seeds a scratch DB for the planner-judgment feature: the mixed week (triaged), open questions, email to-dos for
// today (some grouped under a planned session) and a logged-in session.
// Run: DATABASE_PATH=/tmp/x/judgment.db node --experimental-strip-types tests/fixtures/judgment-seed.ts
// Then start the dev server with the same DATABASE_PATH and ALLOWED_EMAILS=test@example.test,
// and send the printed SESSION_COOKIE as the cookie named `session`.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
import { openDb, migrate } from "../../src/lib/db/index.ts";
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
import { EMAILS, EMAIL_TASKS, NOW, WEEK, addAccount, addEmail, addEvent } from "./judgment/week.ts";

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
if (rel === "" || !rel.startsWith("..")) fail(`${dbPath} is inside the repo data dir`);

mkdirSync(dirname(dbPath), { recursive: true });
const existed = existsSync(dbPath);
const db = openDb(dbPath);
migrate(db);
if (existed) {
  const other = db.prepare("SELECT COUNT(*) n FROM users WHERE email <> ?").get(EMAIL) as { n: number };
  if (other.n > 0) fail(`${dbPath} holds other users`);
}

const userId = randomUUID();
db.prepare("DELETE FROM users WHERE email = ?").run(EMAIL); // cascades; fresh fixture each run
db.prepare("INSERT INTO users(id,google_sub,email,name) VALUES(?,?,?,?)").run(userId, `fake-sub-${userId}`, EMAIL, "Test User");
db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES(?,?,?)").run(randomUUID(), userId, "America/New_York");

// Mirrors createSession in src/lib/auth/session.ts (not imported: it pulls in next/headers).
const token = randomBytes(32).toString("base64url");
const now = Date.now();
db.prepare(
  "INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,user_agent,last_seen_at) VALUES(?,?,?,?,?,?)",
).run(
  randomUUID(),
  userId,
  createHash("sha256").update(token).digest("hex"),
  new Date(now + 30 * 86_400_000).toISOString(),
  "fixture",
  new Date(now).toISOString(),
);


// Fixture dates are written for NOW (2026-02-02); shift them by whole days so NOW maps to today.
const DAY = 86_400_000;
const delta = Math.round((Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${NOW.slice(0, 10)}T00:00:00Z`)) / DAY);
const shiftIso = (v: string): string => new Date(Date.parse(v) + delta * DAY).toISOString().replace(/\.000Z$/, "Z");
const shiftYmd = (v: string): string => shiftIso(`${v}T00:00:00Z`).slice(0, 10);

// The mixed week (shifted to today) with the triage a good extractor would produce.
const acc = addAccount(db, userId);
const CLASS: Record<string, string> = {
  class: "essential", shift: "essential", exam: "essential", meeting: "essential", club: "optional", webinar: "optional",
  declined: "noise", dup: "noise", ooo: "noise", newsletter: "noise", office: "ask", mine: "optional",
};
for (const s of WEEK) {
  const id = addEvent(db, userId, { ...s, start: shiftIso(s.start), end: s.end ? shiftIso(s.end) : undefined });
  db.prepare("INSERT INTO event_triage(user_id,event_id,class,reason,confidence,content_hash) VALUES(?,?,?,?,?,?)").run(
    userId, id, CLASS[s.key], "seeded", 0.8, "seed",
  );
}
const open = (kind: string, refType: string, refId: string, prompt: string, dates: string[]) =>
  db.prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,affected_dates) VALUES(?,?,?,?,?,?,?)").run(
    randomUUID(), userId, kind, refType, refId, prompt, JSON.stringify(dates),
  );
open("event", "event", "ev-office", "Do you need Office hours?", [shiftYmd("2026-02-05")]);
open("event", "event", "ev-webinar", "Is the Careers in AI webinar worth attending?", [shiftYmd("2026-02-05")]);
open("estimate", "task", "em-reply", "Is 30 minutes enough to reply to your advisor?", []);

// Email to-dos for today; the first two are grouped under a planned session today.
for (const e of EMAILS) {
  addEmail(db, userId, acc, { ...e, extracted: e.extracted?.map((x: { date: string }) => ({ ...x, date: shiftIso(x.date) })) as typeof e.extracted });
}
const today = new Date();
const ymd = today.toISOString().slice(0, 10);
const at = (h: number) => new Date(`${ymd}T${String(h).padStart(2, "0")}:00:00.000Z`).toISOString();
const sessionId = randomUUID();
db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source,category) VALUES(?,?,?,?,?,?,?,?)').run(
  sessionId, userId, "Admin block", at(15), at(16), "planned", "deterministic", "task",
);
EMAIL_TASKS.filter((t: { priority: number }) => t.priority >= 2).forEach((t: Record<string, unknown>, i: number) => {
  db.prepare(
    "INSERT INTO todos(id,user_id,session_id,title,priority,due,source,source_ref,due_at,estimate_min,area,link_url,explainer) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    randomUUID(), userId, i < 2 ? sessionId : null, t.title, t.priority, ymd, "email", t.ref, t.due_at ? shiftIso(t.due_at as string) : null, t.estimate_min, t.area,
    `https://mail.google.com/mail/u/0/#inbox/${t.ref}`, t.explainer,
  );
});

const n = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n;
console.log(`events: ${n("SELECT COUNT(*) n FROM events WHERE user_id=?")} (${n("SELECT COUNT(*) n FROM event_triage WHERE user_id=? AND class='noise'")} noise)`);
console.log(`open questions: ${n("SELECT COUNT(*) n FROM questions WHERE user_id=? AND status='open'")}`);
console.log(`email todos: ${n("SELECT COUNT(*) n FROM todos WHERE user_id=? AND source='email'")} (${n("SELECT COUNT(*) n FROM todos WHERE user_id=? AND session_id IS NOT NULL")} with session)`);
console.log(`SESSION_COOKIE=${token}`);
console.log("Dev server needs ALLOWED_EMAILS=test@example.test; send the cookie as `session`.");
db.close();
