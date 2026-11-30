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
