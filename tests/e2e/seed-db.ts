// Fresh SQLite file for the e2e server: all migrations plus the one local owner account (LOCAL_USER_EMAIL).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { attachmentsRoot } from "../../src/lib/attachments/store";
import { getDb, migrate } from "../../src/lib/db";
import { addDays } from "../../src/lib/life/calendar";

const path = process.env.DATABASE_PATH;
if (!path || !path.includes("e2e")) throw new Error("seed-db: DATABASE_PATH must be an e2e file");
for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
const db = getDb();
migrate(db);
db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES ('u-e2e', 'local-e2e', ?, 'Owner')").run(process.env.LOCAL_USER_EMAIL);
console.log(`seed-db: ${path}`);

const today = new Date().toISOString().slice(0, 10);
const ev = db.prepare(`INSERT INTO events (id, user_id, source, external_id, title, "start", "end", all_day) VALUES (?, 'u-e2e', 'e2e', ?, ?, ?, ?, ?)`);
ev.run("e2e-cal-1", "cal-1", "E2E dentist", `${today}T12:00:00.000Z`, `${today}T13:00:00.000Z`, 0);
ev.run("e2e-cal-2", "cal-2", "E2E holiday", `${today}T00:00:00.000Z`, `${addDays(today, 1)}T00:00:00.000Z`, 1);
db.prepare(`INSERT INTO planned_sessions (id, user_id, title, "start", "end") VALUES ('e2e-cal-s1', 'u-e2e', 'E2E study session', ?, ?)`)
  .run(`${today}T15:00:00.000Z`, `${today}T16:00:00.000Z`);
db.prepare("INSERT INTO todos (id, user_id, title, due, priority) VALUES ('e2e-todo-1', 'u-e2e', 'E2E due today', ?, 2), ('e2e-todo-2', 'u-e2e', 'E2E reschedule me', NULL, NULL)")
  .run(today);

/** A plain-colour PNG of the given size (8-bit RGB). */
function png(width: number, height: number, rgb: number[]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(rgb))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
// Agent images for agent-images.spec.ts; POST /__mock/agent-images (mock-hub.mjs) posts the messages that name these ids.
const dir = join(attachmentsRoot(), "u-e2e");
mkdirSync(dir, { recursive: true });
const img = db.prepare("INSERT INTO ops_attachments(id,user_id,scope,message_id,name,mime,size,sha256,caption,agent_target) VALUES(?,'u-e2e','console',?,?,'image/png',?,'e2e',?,?)");
for (const [i, target] of ["console:work", "job:job-w2", "job:job-w5"].entries()) {
  for (const [j, [name, caption, bytes]] of ([["desk.png", "Search page, desktop", png(1600, 1000, [52, 94, 140])], ["phone.png", null, png(390, 1600, [140, 82, 52])]] as const).entries()) {
    const id = `${i}${j}`.repeat(16);
    writeFileSync(join(dir, id), bytes);
    img.run(id, `agent:${target}`, name, bytes.length, caption, target);
  }
}
// The options of job-w1's two art-direction rounds (art-direction.spec.ts); POST /__mock/art-direction asks the questions.
for (const [round, shades] of [["a", 150], ["b", 200]] as const) {
  for (const n of [0, 1, 2]) {
    const id = `${round}${n}`.repeat(16);
    const bytes = png(1440, 900, [0, 1, 2].map((c) => (c === n ? shades : 60)));
    writeFileSync(join(dir, id), bytes);
    img.run(id, "agent:job:job-w1", `option-${n}.png`, bytes.length, null, "job:job-w1");
  }
}
