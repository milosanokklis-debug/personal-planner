// RED tests for `npm run lab -- snapshot` (lab/snapshot.ts runSnapshot + CLI). Fake users only.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_DOCKER = fileURLToPath(new URL("./fixtures/fake-docker.mjs", import.meta.url));
const ALICE = "alice.test@example.com";
const BOB = "bob@example.com";
const SECRETS = [
  "TOKEN-ALICE-ACCESS-123", "TOKEN-ALICE-REFRESH-123", "TOKEN-BOB-ACCESS-456", "TOKEN-BOB-REFRESH-456",
  "GRANT-ALICE-ACCESS-789", "GRANT-ALICE-REFRESH-789", "GRANT-BOB-ACCESS-790", "GRANT-BOB-REFRESH-790",
  "HASH-SESSION-ALICE", "HASH-SESSION-BOB", "HASH-DEVICE-ALICE", "HASH-DEVICE-BOB",
  "SECRET-TOTP-ALICE", "SECRET-TOTP-BOB", "HASH-RECOVERY-ALICE", "HASH-RECOVERY-BOB",
  "SYNC-BOB", // Alice's sync_token is a cursor, not a credential: not asserted blank.
];
const CLEAR_ZERO = /no user|0 users|not found/i;
const CLEAR_TWO = /2 users|more than one|ambiguous|multiple/i;
const CLEAR_NONE = /LAB_USER_EMAIL|--user/;
const NO_STACK = /\bat .*\.ts:\d+/;

type Db = ReturnType<typeof openDb>;
const ENV_KEYS = ["LAB_DIR", "LAB_USER_EMAIL", "LAB_DOCKER", "LAB_CONTAINER", "FAKE_DOCKER_DB", "FAKE_DOCKER_ROOT", "FAKE_DOCKER_LOG", "FAKE_DOCKER_FAIL"];
let saved: Record<string, string | undefined>;
let tmp: string;
let labDir: string;
let binDir: string;
let savedPath: string | undefined;
let src: string;

const exists = (db: Db, t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

function seed(path: string, extraUsers: [string, string][] = []) {
  const db = openDb(path);
  migrate(db);
  // 2FA tables are dropped by a later migration; recreate minimal ones so the strip is still exercised.
  if (!exists(db, "totp_credentials")) db.exec("CREATE TABLE totp_credentials (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, secret_enc TEXT NOT NULL)");
  if (!exists(db, "recovery_codes")) db.exec("CREATE TABLE recovery_codes (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, code_hash TEXT NOT NULL)");
  if (!exists(db, "trusted_devices")) db.exec("CREATE TABLE trusted_devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL)");
  const users: [string, string, string][] = [["u-alice", "alice", ALICE], ["u-bob", "bob", BOB], ...extraUsers.map(([id, e]) => [id, id, e] as [string, string, string])];
  for (const [id, who, email] of users) {
    const W = who.toUpperCase();
    db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run(id, `sub-${id}`, email, who);
    db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES (?,?,?,?,?,?,?)').run(`ev-${id}`, id, "google", `x-${id}`, `Event ${who}`, "2026-02-02T09:00:00Z", "2026-02-02T10:00:00Z");
    db.prepare("INSERT INTO todos (id, user_id, title) VALUES (?,?,?)").run(`td-${id}`, id, `Todo ${who}`);
    db.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, access_token_enc, refresh_token_enc) VALUES (?,?,?,?,?,?)").run(`la-${id}`, id, "google", `g-${id}`, `TOKEN-${W}-ACCESS-${who === "alice" ? "123" : "456"}`, `TOKEN-${W}-REFRESH-${who === "alice" ? "123" : "456"}`);
    db.prepare("INSERT INTO doc_grants (id, user_id, linked_account_id, scopes, access_token_enc, refresh_token_enc) VALUES (?,?,?,?,?,?)").run(`dg-${id}`, id, `la-${id}`, "docs", `GRANT-${W}-ACCESS-${who === "alice" ? "789" : "790"}`, `GRANT-${W}-REFRESH-${who === "alice" ? "789" : "790"}`);
    db.prepare("INSERT INTO auth_sessions (id, user_id, token_hash, expires_at) VALUES (?,?,?,?)").run(`as-${id}`, id, `HASH-SESSION-${W}`, "2099-01-01");
    db.prepare("INSERT INTO trusted_devices (id, user_id, token_hash, expires_at) VALUES (?,?,?,?)").run(`td-${id}`, id, `HASH-DEVICE-${W}`, "2099-01-01");
    db.prepare("INSERT INTO totp_credentials (id, user_id, secret_enc) VALUES (?,?,?)").run(`tc-${id}`, id, `SECRET-TOTP-${W}`);
    db.prepare("INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (?,?,?)").run(`rc-${id}`, id, `HASH-RECOVERY-${W}`);
    db.prepare("INSERT INTO calendars (id, user_id, linked_account_id, external_id, sync_token) VALUES (?,?,?,?,?)").run(`cal-${id}`, id, `la-${id}`, `c-${id}`, `SYNC-${W}`);
    db.prepare("INSERT INTO user_settings (user_id) VALUES (?)").run(id);
    db.prepare("INSERT INTO goals (id, user_id, kind, title) VALUES (?,?,?,?)").run(`go-${id}`, id, "other", `Goal ${who}`);
    db.prepare("INSERT INTO memories (id, user_id, kind, content) VALUES (?,?,?,?)").run(`me-${id}`, id, "decision", `Memory ${who}`);
    db.prepare("INSERT INTO documents (id, user_id, file_id, title) VALUES (?,?,?,?)").run(`do-${id}`, id, `f-${id}`, `Doc ${who}`);
    db.prepare("INSERT INTO assistant_messages (id, user_id, role, content) VALUES (?,?,?,?)").run(`am-${id}`, id, "user", `Msg ${who}`);
    db.prepare("INSERT INTO streaks (user_id) VALUES (?)").run(id);
    db.prepare("INSERT INTO plan_notes (id, user_id, ref, note) VALUES (?,?,?,?)").run(`pn-${id}`, id, "r", `Note ${who}`);
    db.prepare("INSERT INTO task_log (id, user_id, kind) VALUES (?,?,?)").run(`tl-${id}`, id, "other");
  }
  db.close();
}

const snapPath = () => join(labDir, "snapshot", "planner.db");
// Dynamic import so a missing lab/snapshot.ts fails the test, not the file.
const run = async (opts: { from?: string; user?: string }) => {
  const p = join(PW, "lab", "snapshot.ts");
  const mod = await import(/* @vite-ignore */ p);
  return mod.runSnapshot(opts) as Promise<{ userId: string; source: string; path: string }>;
};
const cli = (args: string[]) =>
  spawnSync("npx", ["tsx", "lab/cli.ts", "snapshot", ...args], { cwd: PW, encoding: "utf8", timeout: 60_000, env: { ...process.env, LAB_DIR: labDir, PATH: process.env.PATH } });
const q = (db: Db, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

function expectAliceOnly() {
  const db = openDb(snapPath());
  try {
    expect(q(db, "SELECT id FROM users").map((r) => r.id)).toEqual(["u-alice"]);
    for (const t of ["events", "todos", "linked_accounts", "doc_grants", "calendars", "goals", "memories", "documents", "assistant_messages", "user_settings"]) {
      expect(q(db, `SELECT user_id FROM ${t}`).map((r) => r.user_id), t).toEqual(["u-alice"]);
    }
    // Generic: every table with a user_id column holds only Alice's rows.
    for (const { name } of q(db, "SELECT name FROM sqlite_master WHERE type='table'") as { name: string }[]) {
      if (!q(db, `SELECT 1 FROM pragma_table_info('${name}') WHERE name='user_id'`).length) continue;
      expect(q(db, `SELECT 1 FROM "${name}" WHERE user_id IS NOT 'u-alice'`), name).toEqual([]);
    }
    for (const t of ["auth_sessions", "totp_credentials", "recovery_codes", "trusted_devices"]) {
      if (exists(db, t)) expect(q(db, `SELECT 1 FROM ${t}`), t).toEqual([]);
    }
    for (const t of ["linked_accounts", "doc_grants"]) {
      for (const r of q(db, `SELECT access_token_enc, refresh_token_enc FROM ${t}`)) {
        expect(r.access_token_enc || "").toBe("");
        expect(r.refresh_token_enc || "").toBe("");
      }
    }
  } finally {
    db.close();
  }
  const raw = readFileSync(snapPath());
  for (const s of [BOB, "bob@", ...SECRETS]) expect(raw.includes(Buffer.from(s)), s).toBe(false);
  expect(statSync(snapPath()).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(labDir, "snapshot")).sort()).toEqual(["meta.json", "planner.db"]);
  expect(readdirSync(labDir)).toEqual(["snapshot"]);
  const metaText = readFileSync(join(labDir, "snapshot", "meta.json"), "utf8");
  expect(metaText).not.toContain("@");
  return JSON.parse(metaText);
}

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  tmp = mkdtempSync(join(tmpdir(), "snap-test-"));
  // A failing `docker` first on PATH: an impl that ignores LAB_DOCKER cannot reach the real one.
  binDir = join(tmp, "bin");
  mkdirSync(binDir);
  writeFileSync(join(binDir, "docker"), "#!/bin/sh\necho 'stub docker: not allowed' >&2\nexit 1\n", { mode: 0o755 });
  savedPath = process.env.PATH;
  process.env.PATH = `${binDir}:${savedPath}`;
  labDir = join(tmp, "lab");
  mkdirSync(labDir);
  src = join(tmp, "src.db");
  process.env.LAB_DIR = labDir;
});
afterEach(() => {
  for (const k of ENV_KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  process.env.PATH = savedPath;
  rmSync(tmp, { recursive: true, force: true });
});

describe("lab snapshot", () => {
  it("AC-3.1: keeps only the chosen user and leaves no secrets in the raw bytes", async () => {
    seed(src);
    const before = { sha: createHash("sha256").update(readFileSync(src)).digest("hex"), mtime: statSync(src).mtimeMs };
    const r = await run({ from: src, user: "alice.test" });
    expect(r).toMatchObject({ userId: "u-alice", source: "file", path: snapPath() });
    expect({ sha: createHash("sha256").update(readFileSync(src)).digest("hex"), mtime: statSync(src).mtimeMs }).toEqual(before);
    const sdb = openDb(src);
    expect(q(sdb, "SELECT id FROM users WHERE id='u-bob'")).toHaveLength(1);
    sdb.close();
    const meta = expectAliceOnly();
    expect(meta).toMatchObject({ user_id: "u-alice", source: "file" });
    expect(Number.isNaN(Date.parse(meta.taken_at))).toBe(false);
  });

  it("AC-3.1: full email match is case-insensitive", async () => {
    seed(src);
    const r = await run({ from: src, user: "Alice.Test@Example.COM" });
    expect(r.userId).toBe("u-alice");
    expectAliceOnly();
  });

  it("AC-3.1: CLI snapshot --from --user exits 0", () => {
    seed(src);
    const r = cli(["--from", src, "--user", "alice.test"]);
    expect(r.stderr).not.toContain("Error");
    expect(r.status).toBe(0);
    expectAliceOnly();
  });

  it("AC-3.2: ambiguous local-part rejects and writes nothing", async () => {
    seed(src, [["u-alice2", "alice.test@other.example"]]);
    const err = await run({ from: src, user: "alice.test" }).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(CLEAR_TWO);
    expect(err!.message).not.toContain("@");
    expect(err!.message).not.toMatch(/\bmissing|Cannot find|Failed to load/i);
    expect(existsSync(join(labDir, "snapshot"))).toBe(false);
    expect(readdirSync(labDir)).toEqual([]);
  });

  it("AC-3.2: zero matches rejects and writes nothing", async () => {
    seed(src);
    const err = await run({ from: src, user: "nobody" }).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(CLEAR_ZERO);
    expect(err!.message).not.toContain("@");
    expect(err!.message).not.toMatch(/Cannot find|Failed to load/i);
    expect(existsSync(join(labDir, "snapshot"))).toBe(false);
    expect(readdirSync(labDir)).toEqual([]);
  });

  it("AC-3.2: CLI exits non-zero with an email-free message", () => {
    seed(src);
    const r = cli(["--from", src, "--user", "nobody"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(CLEAR_ZERO);
    expect(r.stderr).not.toMatch(NO_STACK);
    expect(r.stderr).not.toContain("@");
    expect(existsSync(join(labDir, "snapshot"))).toBe(false);
  });

  it("AC-3.2: CLI two matches exits non-zero with a clear message", () => {
    seed(src, [["u-alice2", "alice.test@other.example"]]);
    const r = cli(["--from", src, "--user", "alice.test"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(CLEAR_TWO);
    expect(r.stderr).not.toMatch(NO_STACK);
    expect(r.stderr).not.toContain("@");
    expect(existsSync(join(labDir, "snapshot"))).toBe(false);
  });

  it("AC-3.3: user defaults to LAB_USER_EMAIL, meta.json has no email", async () => {
    seed(src);
    process.env.LAB_USER_EMAIL = BOB;
    const r = await run({ from: src });
    expect(r.userId).toBe("u-bob");
    const db = openDb(snapPath());
    expect(q(db, "SELECT id FROM users").map((x) => x.id)).toEqual(["u-bob"]);
    db.close();
    const meta = readFileSync(join(labDir, "snapshot", "meta.json"), "utf8");
    expect(meta).not.toContain("@");
    expect(meta).not.toContain(BOB);
    expect(JSON.parse(meta).user_id).toBe("u-bob");
  });

  it("AC-3.3: no user and no LAB_USER_EMAIL rejects", async () => {
    seed(src);
    const err = await run({ from: src }).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(CLEAR_NONE);
    expect(err!.message).not.toContain("@");
    expect(err!.message).not.toMatch(/Cannot find|Failed to load/i);
    expect(existsSync(join(labDir, "snapshot"))).toBe(false);
  });

  describe("docker route", () => {
    let root: string;
    let log: string;
    const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) : []);
    const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
    const tmpFiles = () => (existsSync(join(root, "tmp")) ? readdirSync(join(root, "tmp")) : []);

    beforeEach(() => {
      root = join(tmp, "container");
      log = join(tmp, "docker.log");
      mkdirSync(root);
      seed(src);
      Object.assign(process.env, { LAB_DOCKER: FAKE_DOCKER, FAKE_DOCKER_DB: src, FAKE_DOCKER_ROOT: root, FAKE_DOCKER_LOG: log, LAB_USER_EMAIL: ALICE });
    });

    it("AC-3.4: backup via exec, cp, then rm -f; source untouched", async () => {
      const before = { sha: sha(src), mtime: statSync(src).mtimeMs };
      const r = await run({});
      expect(r).toMatchObject({ userId: "u-alice", source: "docker" });
      expect(expectAliceOnly()).toMatchObject({ source: "docker" });
      const c = calls();
      expect(c.map((a) => a.slice(0, 1).concat(a[2] === "node" ? ["node"] : a[2] === "rm" ? ["rm"] : []).join(" "))).toEqual(["exec node", "cp", "exec rm"]);
      expect(c.some((a) => a.includes("compose"))).toBe(false);
      const exec = c[0];
      expect(exec.slice(0, 4)).toEqual(["exec", "personal-planner-planner-1", "node", "-e"]);
      expect(exec[4]).toMatch(/new \w+\([^)]*readonly:\s*true/);
      expect(exec[4]).toContain("backup(");
      const tmpPath = /\/tmp\/lab-snapshot-[A-Za-z0-9]+\.db/.exec(exec[4])![0];
      expect(c[1][1]).toMatch(new RegExp(`^personal-planner-planner-1:${tmpPath.replace(/\./g, "\\.")}$`));
      expect(c[2]).toEqual(["exec", "personal-planner-planner-1", "rm", "-f", tmpPath]);
      expect(tmpFiles()).toEqual([]);
      expect({ sha: sha(src), mtime: statSync(src).mtimeMs }).toEqual(before);
    });

    it("AC-3.4: cp failure rejects, still runs rm -f, writes nothing", async () => {
      process.env.FAKE_DOCKER_FAIL = "cp";
      const err = await run({}).then(() => null, (e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err!.message).not.toMatch(/@/);
      expect(err!.message).not.toMatch(/Cannot find|Failed to load/i);
      const c = calls();
      expect(c.at(-1)!.slice(2, 4)).toEqual(["rm", "-f"]);
      expect(tmpFiles()).toEqual([]);
      expect(existsSync(join(labDir, "snapshot"))).toBe(false);
      expect(readdirSync(labDir)).toEqual([]);
    });

    it("AC-3.4: exec failure rejects and still runs rm -f", async () => {
      process.env.FAKE_DOCKER_FAIL = "exec";
      const err = await run({}).then(() => null, (e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err!.message).not.toMatch(/Cannot find|Failed to load/i);
      expect(calls().at(-1)!.slice(2, 4)).toEqual(["rm", "-f"]);
      expect(existsSync(join(labDir, "snapshot"))).toBe(false);
    });

    it("AC-3.4: LAB_CONTAINER overrides the default container name", async () => {
      process.env.LAB_CONTAINER = "custom-box";
      await run({});
      const c = calls();
      expect(c.length).toBe(3);
      expect(c[0][1]).toBe("custom-box");
      expect(c[1][1]).toMatch(/^custom-box:/);
      expect(c[2][1]).toBe("custom-box");
    });
  });
});
