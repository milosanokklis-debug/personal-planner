// Fresh SQLite file for the e2e server: all migrations plus the one local owner account (LOCAL_USER_EMAIL).
import { rmSync } from "node:fs";
import { getDb, migrate } from "../../src/lib/db";

const path = process.env.DATABASE_PATH;
if (!path || !path.includes("e2e")) throw new Error("seed-db: DATABASE_PATH must be an e2e file");
for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
const db = getDb();
migrate(db);
db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES ('u-e2e', 'local-e2e', ?, 'Owner')").run(process.env.LOCAL_USER_EMAIL);
console.log(`seed-db: ${path}`);

// /life/calendar (tests/e2e/life-calendar.spec.ts): an event, an all-day event and a planned session today (UTC).
const today = new Date().toISOString().slice(0, 10);
const ev = db.prepare(`INSERT INTO events (id, user_id, source, external_id, title, "start", "end", all_day) VALUES (?, 'u-e2e', 'e2e', ?, ?, ?, ?, ?)`);
ev.run("e2e-cal-1", "cal-1", "E2E dentist", `${today}T12:00:00.000Z`, `${today}T13:00:00.000Z`, 0);
ev.run("e2e-cal-2", "cal-2", "E2E holiday", `${today}T00:00:00.000Z`, new Date(Date.parse(today) + 86_400_000).toISOString(), 1);
db.prepare(`INSERT INTO planned_sessions (id, user_id, title, "start", "end") VALUES ('e2e-cal-s1', 'u-e2e', 'E2E study session', ?, ?)`)
  .run(`${today}T15:00:00.000Z`, `${today}T16:00:00.000Z`);
