// RED tests for lab/scrub.ts (AC-8.2): denylist from a snapshot, diff scanning, staged-diff scrubbing. Fake data only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));
const clean = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const sh = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env: clean(), encoding: "utf8" }).trim();
const REDACTED = "[redacted: contained personal data]";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "scrub-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function seedSnapshot(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const db = openDb(join(dir, "planner.db"));
  migrate(db);
  db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "sub-u1", "dana.test@example.com", "Dana Quillfeather");
  db.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, account_email) VALUES (?,?,?,?,?)").run("la1", "u1", "google", "x1", "dana.test@example.com");
  db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES (?,?,?,?,?,?,?)').run("e1", "u1", "google", "x1", "Zebrafish Seminar", "2026-06-10T15:00:00Z", "2026-06-10T16:00:00Z");
  db.prepare("INSERT INTO todos (id, user_id, title) VALUES (?,?,?)").run("t1", "u1", "Buy Marzipan");
  db.prepare("INSERT INTO goals (id, user_id, kind, title) VALUES (?,?,?,?)").run("g1", "u1", "gym", "Kettlebell Club");
  db.prepare("INSERT INTO email_items (id, user_id, linked_account_id, message_id, sender, subject) VALUES (?,?,?,?,?,?)").run("m1", "u1", "la1", "mid1", "Prof Oddsworth <odds@univ.example>", "Quarterly Pumpernickel Report");
  db.prepare("INSERT INTO todos (id, user_id, title) VALUES (?,?,?)").run("t2", "u1", "ab"); // too short
  db.close();
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ user_id: "u1", taken_at: "2026-06-10T12:00:00.000Z", source: "test" }));
  return dir;
}

function repo(): string {
  const w = join(tmp, "wt");
  mkdirSync(w);
  sh(w, "init", "-b", "main");
  sh(w, "config", "user.email", "t@example.com");
  sh(w, "config", "user.name", "T");
  mkdirSync(join(w, "lab", "history"), { recursive: true });
  writeFileSync(join(w, "src.ts"), "export const a = 1;\n");
  writeFileSync(join(w, "lab", "history", "log.md"), "# log\n");
  sh(w, "add", ".");
  sh(w, "commit", "-m", "init");
  return w;
}

describe("lab scrub (AC-8.2)", () => {
  it("AC-8.2: buildDenylist collects lowercased unique >=4 char terms from titles, mail, user", async () => {
    const { buildDenylist } = await load("lab/scrub.ts");
    const list = buildDenylist(seedSnapshot(join(tmp, "snap"))) as string[];
    for (const t of ["zebrafish seminar", "buy marzipan", "kettlebell club", "quarterly pumpernickel report", "dana.test@example.com", "dana.test", "dana quillfeather"])
      expect(list).toContain(t);
    expect(list.some((t) => t.includes("oddsworth"))).toBe(true);
    expect(list.every((t) => t.length >= 4 && t === t.toLowerCase() && t === t.trim())).toBe(true);
    expect(list).not.toContain("ab");
    expect(new Set(list).size).toBe(list.length);
  });

  it("AC-8.2: scrubDiff reports case-insensitive hits per file and term", async () => {
    const { scrubDiff } = await load("lab/scrub.ts");
    const r = scrubDiff(
      [
        { file: "a.ts", line: "see ZEBRAFISH Seminar notes" },
        { file: "b.ts", line: "nothing here" },
      ],
      ["zebrafish seminar", "marzipan"],
    ) as { hits: { file: string; term: string }[] };
    expect(r.hits).toEqual([{ file: "a.ts", term: "zebrafish seminar" }]);
    expect((scrubDiff([], ["marzipan"]) as { hits: unknown[] }).hits).toEqual([]);
  });

  it("AC-8.2: scrubStaged on a clean diff is clean and changes nothing", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "src.ts"), "export const a = 2;\n");
    sh(w, "add", "src.ts");
    const r = scrubStaged(w, ["marzipan"]);
    expect(r).toEqual({ clean: true, redacted: [], rejectedCode: [] });
    expect(readFileSync(join(w, "src.ts"), "utf8")).toBe("export const a = 2;\n");
  });

  it("AC-8.2: a hit in lab/history/ redacts the line, restages and ends clean", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    const f = join(w, "lab", "history", "log.md");
    writeFileSync(f, "# log\nmet about Buy Marzipan today\nsafe line\n");
    sh(w, "add", "lab/history/log.md");
    const r = scrubStaged(w, ["buy marzipan"]) as { clean: boolean; redacted: string[]; rejectedCode: string[] };
    expect(r.clean).toBe(true);
    expect(r.redacted).toEqual(["lab/history/log.md"]);
    expect(r.rejectedCode).toEqual([]);
    expect(readFileSync(f, "utf8")).toBe(`# log\n${REDACTED}\nsafe line\n`);
    expect(sh(w, "show", ":lab/history/log.md")).not.toMatch(/marzipan/i);
    expect(sh(w, "show", ":lab/history/log.md")).toContain(REDACTED);
  });

  it("AC-8.2: a hit in code reverts a modified file and lists it in rejectedCode", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "src.ts"), 'export const a = "Zebrafish Seminar";\n');
    sh(w, "add", "src.ts");
    const r = scrubStaged(w, ["zebrafish seminar"]) as { clean: boolean; redacted: string[]; rejectedCode: string[] };
    expect(r.rejectedCode).toEqual(["src.ts"]);
    expect(r.redacted).toEqual([]);
    expect(r.clean).toBe(true);
    expect(readFileSync(join(w, "src.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(sh(w, "diff", "--cached", "--name-only")).toBe("");
  });

  it("AC-8.2: a hit in a new code file removes it and lists it in rejectedCode", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "new.ts"), "// dana.test@example.com\n");
    sh(w, "add", "new.ts");
    const r = scrubStaged(w, ["dana.test@example.com"]) as { clean: boolean; rejectedCode: string[] };
    expect(r.rejectedCode).toEqual(["new.ts"]);
    expect(existsSync(join(w, "new.ts"))).toBe(false);
    expect(sh(w, "diff", "--cached", "--name-only")).toBe("");
  });

  it("AC-8.2: only added lines are scanned, not context or removed lines", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "src.ts"), "// marzipan\nexport const a = 1;\n");
    sh(w, "add", "src.ts");
    sh(w, "commit", "-m", "has term");
    writeFileSync(join(w, "src.ts"), "// marzipan\nexport const a = 2;\n");
    sh(w, "add", "src.ts");
    const r = scrubStaged(w, ["marzipan"]);
    expect(r).toEqual({ clean: true, redacted: [], rejectedCode: [] });
  });
});

describe("review fixes: scrub leaks", () => {
  const stage = (w: string, name: string, body: string | Buffer) => { writeFileSync(join(w, name), body); sh(w, "add", "--", name); };

  it("a quoted/unicode path is scanned and rejected by its exact name", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    stage(w, 'café "q".ts', "// Zebrafish Seminar\n");
    const r = scrubStaged(w, ["zebrafish seminar"]);
    expect(r).toEqual({ clean: true, redacted: [], rejectedCode: ['café "q".ts'] });
    expect(existsSync(join(w, 'café "q".ts'))).toBe(false);
  });

  it('an added line starting "++ " is not mistaken for a header', async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "src.ts"), "export const a = 1;\n++ marzipan\n");
    sh(w, "add", "src.ts");
    expect(scrubStaged(w, ["marzipan"]).rejectedCode).toEqual(["src.ts"]);
  });

  it("a seeded term in a file NAME is rejected even with clean content", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    stage(w, "marzipan-notes.ts", "export {};\n");
    stage(w, "lab/history/marzipan.md", "ok\n");
    const r = scrubStaged(w, ["marzipan"]);
    expect(r.rejectedCode.sort()).toEqual(["lab/history/marzipan.md", "marzipan-notes.ts"]);
    expect(r.clean).toBe(true);
    expect(sh(w, "diff", "--cached", "--name-only")).toBe("");
  });

  it("an added binary file is reverted", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    stage(w, "blob.dat", Buffer.from([0, 1, 2, 0, 255, 0]));
    const r = scrubStaged(w, ["marzipan"]);
    expect(r.rejectedCode).toEqual(["blob.dat"]);
    expect(existsSync(join(w, "blob.dat"))).toBe(false);
  });

  it("denylist covers descriptions, locations, questions, notes, triage reasons, onboarding answers and 3-char terms", async () => {
    const { buildDenylist } = await load("lab/scrub.ts");
    const dir = join(tmp, "snap2");
    mkdirSync(dir);
    const db = openDb(join(dir, "planner.db"));
    migrate(db);
    db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "s", "a@example.com", "Bo");
    db.prepare('INSERT INTO events (id, user_id, source, external_id, title, "start", "end", description, location) VALUES (?,?,?,?,?,?,?,?,?)').run("e1", "u1", "g", "x", "t", "2026-01-01", "2026-01-02", "Quasar Briefing", "Room Wombat");
    db.prepare("INSERT INTO questions (id, user_id, kind, ref_type, ref_id, prompt) VALUES (?,?,?,?,?,?)").run("q1", "u1", "other", "todo", "t", "Is Pangolin Day free?");
    db.prepare("INSERT INTO plan_notes (id, user_id, ref, kind, note) VALUES (?,?,?,?,?)").run("n1", "u1", "r", "triage", "Skipped Narwhal Sync");
    db.prepare("INSERT INTO event_triage (user_id, event_id, class, reason, content_hash) VALUES (?,?,?,?,?)").run("u1", "e1", "noise", "Axolotl standup", "h");
    db.prepare("INSERT INTO onboarding_profile (user_id, answers) VALUES (?,?)").run("u1", JSON.stringify({ school: "Zzyzx Academy", n: [{ x: "Kiwi" }] }));
    db.close();
    const list = buildDenylist(dir) as string[];
    for (const t of ["quasar briefing", "room wombat", "is pangolin day free?", "skipped narwhal sync", "axolotl standup", "zzyzx academy", "kiwi"]) expect(list).toContain(t);
  });
});

describe("BUG3 scrub: common words, base-tree terms, whole words, hashed hits", () => {
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  function snapshot(dir: string): string {
    mkdirSync(dir, { recursive: true });
    const db = openDb(join(dir, "planner.db"));
    migrate(db);
    db.prepare("INSERT INTO users (id, google_sub, email, name) VALUES (?,?,?,?)").run("u1", "s1", "pat.synth@example.test", "Pat");
    const todo = db.prepare("INSERT INTO todos (id, user_id, title) VALUES (?,?,?)");
    ["Sleep", "Homework", "Marzipan", "Gnomon", "Zebrafish Seminar"].forEach((t, i) => todo.run(`t${i}`, "u1", t));
    db.close();
    return dir;
  }
  const deny = async (base?: { cwd: string; ref: string }) => {
    const { buildDenylist } = await load("lab/scrub.ts");
    return buildDenylist(snapshot(join(tmp, "snap")), base ? { base } : undefined) as string[];
  };

  it("BUG3: stopword single words (sleep, homework) are dropped", async () => {
    const l = await deny();
    expect(l).not.toContain("sleep");
    expect(l).not.toContain("homework");
    expect(l).toContain("gnomon");
  });
  it("BUG3: a single word found in the base tree is dropped; multi-word titles and emails stay strict", async () => {
    const w = repo();
    writeFileSync(join(w, "src.ts"), "// marzipan zebrafish seminar pat.synth@example.test\n");
    sh(w, "add", ".");
    sh(w, "commit", "-m", "words");
    const l = await deny({ cwd: w, ref: "HEAD" });
    expect(l).not.toContain("marzipan");
    expect(l).toContain("gnomon");
    expect(l).toContain("zebrafish seminar");
    expect(l).toContain("pat.synth@example.test");
  });
  it("BUG3: scrubDiff and redactText match whole words only", async () => {
    const { scrubDiff, redactText } = await load("lab/scrub.ts");
    expect((scrubDiff([{ file: "a.ts", line: "a pumpkin patch" }], ["pump"]) as { hits: unknown[] }).hits).toEqual([]);
    expect((scrubDiff([{ file: "a.ts", line: "a PUMP here" }], ["pump"]) as { hits: unknown[] }).hits).toHaveLength(1);
    expect(redactText(["pump"], "pumpkin pump")).toBe("pumpkin [redacted]");
  });
  it("BUG3: a scrub hit records the term as a hash (termHash = sha256 prefix), never plain", async () => {
    const { scrubStaged } = await load("lab/scrub.ts");
    const w = repo();
    writeFileSync(join(w, "src.ts"), "export const a = 'gnomon';\n");
    sh(w, "add", ".");
    const r = scrubStaged(w, ["gnomon"]) as { hits?: { file: string; termHash: string }[] };
    expect(r.hits).toHaveLength(1);
    expect(r.hits![0].termHash).toMatch(/^[0-9a-f]{12,64}$/);
    expect(sha("gnomon").startsWith(r.hits![0].termHash)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("gnomon");
  });
});
