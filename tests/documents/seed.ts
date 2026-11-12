// Seeds a throwaway DB for the Documents page: a user, a login session, two Google accounts (one with a
// doc grant, one without), two documents and two ready extractions (an older accepted one, then one with items to review). No real data.
// Run: DATABASE_PATH=/tmp/x/gdocs.db node --experimental-strip-types tests/documents/seed.ts
// Then start the dev server with the same DATABASE_PATH and ALLOWED_EMAILS=test@example.test and send the
// printed SESSION_COOKIE as the cookie named `session`.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- explicit .ts extension is required by node --experimental-strip-types
import { openDb, migrate } from "../../src/lib/db/index.ts";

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
if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep))) fail(`${dbPath} is inside the repo data dir`);

mkdirSync(dirname(dbPath), { recursive: true });
const existed = existsSync(dbPath);
const db = openDb(dbPath);
if (existed) {
  // Refuse BEFORE migrating: never touch a DB that holds other users (or that we cannot inspect).
  let others = 0;
  try {
    others = (db.prepare("SELECT COUNT(*) n FROM users WHERE email <> ?").get(EMAIL) as { n: number }).n;
  } catch {
    fail(`${dbPath} already exists and is not a planner DB we can inspect`);
  }
  if (others > 0) fail(`${dbPath} holds other users`);
}
migrate(db);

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

const addAccount = (key: string, email: string): string => {
  const id = randomUUID();
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email) VALUES(?,?,?,?,?)").run(
    id,
    userId,
    "google",
    `${key}-ext`,
    email,
  );
  return id;
};
const school = addAccount("school", "alex@school.example.test");
addAccount("personal", "alex.personal@example.test"); // no grant: shows "Connect Google Docs"

const grantId = randomUUID();
db.prepare(
  "INSERT INTO doc_grants(id,user_id,linked_account_id,scopes,access_token_enc,refresh_token_enc,expires_at,status) VALUES(?,?,?,?,?,?,?,'active')",
).run(
  grantId,
  userId,
  school,
  "https://www.googleapis.com/auth/drive.file",
  "fake-encrypted-access-token",
  "fake-encrypted-refresh-token",
  new Date(now + 3_600_000).toISOString(),
);

const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const addDoc = (fileId: string, title: string, checkedH: number): string => {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO documents(id,user_id,grant_id,file_id,title,web_url,modified_time,content_hash,status,last_checked_at) VALUES(?,?,?,?,?,?,?,?,'active',?)",
  ).run(
    id,
    userId,
    grantId,
    fileId,
    title,
    `https://docs.google.com/document/d/${fileId}/edit`,
    hoursAgo(checkedH + 2),
    `hash-${fileId}`,
    hoursAgo(checkedH),
  );
  return id;
};
const planDoc = addDoc("1FakeSpringPlanFakeSpringPlan000000001", "Spring 2027 plan", 1);
addDoc("1FakeScholarshipTrackerFakeTracker00000002", "Scholarship tracker", 26);

// Earlier extraction (accepted items) so the "changed" items below can show what they were before.
const oldExtId = randomUUID();
db.prepare("INSERT INTO doc_extractions(id,document_id,modified_time,content_hash,status,created_at) VALUES(?,?,?,?,'ready',?)").run(
  oldExtId,
  planDoc,
  hoursAgo(30),
  "hash-plan-old",
  hoursAgo(28),
);
const insOld = db.prepare("INSERT INTO doc_items(id,extraction_id,document_id,key,kind,payload,change,status) VALUES(?,?,?,?,?,?,?,'accepted')");
insOld.run(randomUUID(), oldExtId, planDoc, "goal-gpa", "goal", JSON.stringify({ title: "Finish the semester with a 3.5 GPA", goal_kind: "homework", deadline: "2027-05-21", notes: "Aim for A- or better in every class." }), "new");
insOld.run(randomUUID(), oldExtId, planDoc, "todo-advisor", "todo", JSON.stringify({ title: "Email the advisor about the spring schedule" }), "new");

const extId = randomUUID();
db.prepare("INSERT INTO doc_extractions(id,document_id,modified_time,content_hash,status,created_at) VALUES(?,?,?,?,'ready',?)").run(
  extId,
  planDoc,
  hoursAgo(3),
  "hash-plan",
  hoursAgo(1),
);

type Item = { key: string; kind: string; change: string; payload: Record<string, unknown> };
const items: Item[] = [
  { key: "goal-marathon", kind: "goal", change: "new", payload: { title: "Run a half marathon", goal_kind: "personal", deadline: "2027-04-18", notes: "Build to 10 miles by March." } },
  { key: "goal-gpa", kind: "goal", change: "changed", payload: { title: "Finish the semester with a 3.7 GPA", goal_kind: "homework", deadline: "2027-05-07", notes: "Aim for straight A grades; check in monthly." } },
  {
    key: "sch-rhodes",
    kind: "scholarship",
    change: "new",
    payload: {
      title: "Northlane Merit Scholarship",
      deadline: "2027-02-15",
      amount: "$5,000",
      requirements: [{ type: "essay", label: "Personal statement" }, { type: "letters", label: "Two recommendation letters" }],
      milestones: [
        { title: "Outline the essay", due: "2027-01-10" },
        { title: "Request recommendation letters", due: "2027-01-20" },
        { title: "Submit the application", due: "2027-02-12" },
      ],
    },
  },
  { key: "todo-fafsa", kind: "todo", change: "new", payload: { title: "Submit the FAFSA renewal", due: "2027-01-31" } },
  { key: "todo-advisor", kind: "todo", change: "removed", payload: { title: "Email the advisor about the spring schedule" } },
  { key: "fact-vegetarian", kind: "profile_fact", change: "new", payload: { text: "Studies best in the morning before 11am." } },
];
const ins = db.prepare("INSERT INTO doc_items(id,extraction_id,document_id,key,kind,payload,change) VALUES(?,?,?,?,?,?,?)");
for (const i of items) ins.run(randomUUID(), extId, planDoc, i.key, i.kind, JSON.stringify(i.payload), i.change);

console.log(`user: ${EMAIL}; accounts: 2 (1 with doc grant); documents: 2; review items: ${items.length}`);
console.log(`SESSION_COOKIE=${token}`);
console.log("Dev server needs ALLOWED_EMAILS=test@example.test; send the cookie as `session`.");
db.close();
