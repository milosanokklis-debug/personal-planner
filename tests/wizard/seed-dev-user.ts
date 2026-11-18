// Browser-walk seed (not a test): DATABASE_PATH=<db> npx tsx tests/wizard/seed-dev-user.ts
// Sign-in is Google-only; this makes a user + session and prints the cookie to set. The server needs ALLOWED_EMAILS to include EMAIL.
import { randomUUID } from "node:crypto";
import { getDb, migrate } from "@/lib/db";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { insertAccount } from "@/lib/integrations/ics-source";
import { loadSettings } from "@/lib/planner/context";
import { addDays, localDate, weekday, zonedToUtc } from "@/lib/planner/slots";

const EMAIL = "walk@example.test";

async function main() {
  if (process.env.NODE_ENV === "production") { console.error("refusing to seed in production"); process.exit(1); }
  if (!process.env.DATABASE_PATH) { console.error("DATABASE_PATH is required"); process.exit(1); }
  const db = getDb();
  migrate(db);

  const userId = (db.prepare(
    `INSERT INTO users(id,google_sub,email,name) VALUES(?,?,?,?)
     ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email RETURNING id`,
  ).get(randomUUID(), "walk-dev-user", EMAIL, "Walk User") as { id: string }).id;
  db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(?,?)").run(randomUUID(), userId);

  const acct = db.prepare("SELECT id FROM linked_accounts WHERE user_id=? AND provider='ics'").get(userId) as { id: string } | undefined;
  const accountId = acct?.id ?? insertAccount(db, userId, "ics", { host: "example.test", label: "Spring Classes" });
  db.prepare("INSERT OR IGNORE INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES(?,?,?,?,?,1)")
    .run(randomUUID(), userId, accountId, "spring", "Spring Classes");
  const calId = (db.prepare("SELECT id FROM calendars WHERE linked_account_id=? AND external_id='spring'").get(accountId) as { id: string }).id;

  const tz = loadSettings(db, userId).tz;
  const monday = addDays(localDate(Date.now(), tz), -((weekday(localDate(Date.now(), tz)) + 6) % 7));
  // [uid, title, day offset from Monday, start, end, recurring] — recurring ones get the ICS `${uid}:${iso}` suffix; allDay uses date-only
  const fixture: [string, string, number, string, string, boolean][] = [
    ["calc", "Calculus II", 0, "10:00", "10:50", true],
    ["calc", "Calculus II", 2, "10:00", "10:50", true],
    ["calc", "Calculus II", 4, "10:00", "10:50", true],
    ["chem", "Chemistry Lab", 3, "13:00", "15:50", false],
    ["midterm", "Midterm Week", 2, "00:00", "00:00", false],
    ["chess", "Chess Club", 1, "18:00", "19:30", true],
  ];
  const ins = db.prepare(
    `INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",all_day,kind,raw) VALUES(?,?,'ics',?,?,?,?,?,?,'event',?)
     ON CONFLICT(user_id,source,external_id) DO UPDATE SET calendar_id=excluded.calendar_id,title=excluded.title,"start"=excluded."start","end"=excluded."end",all_day=excluded.all_day`,
  );
  for (const [uid, title, d, s, e, rec] of fixture) {
    const date = addDays(monday, d);
    const allDay = title === "Midterm Week";
    const start = new Date(zonedToUtc(date, s, tz)).toISOString();
    const end = new Date(allDay ? zonedToUtc(addDays(date, 1), "00:00", tz) : zonedToUtc(date, e, tz)).toISOString();
    ins.run(randomUUID(), userId, rec ? `${accountId}:${uid}:${start}` : `${accountId}:${uid}`, calId, title, start, end, allDay ? 1 : 0, JSON.stringify({}));
  }

  const { token } = await createSession(userId, { userAgent: "walk-seed" });
  console.error(`user id: ${userId}`); // stderr keeps stdout to exactly the two cookie lines
  console.log(`COOKIE_NAME=${SESSION_COOKIE}`);
  console.log(`COOKIE_VALUE=${token}`);
}
main();
