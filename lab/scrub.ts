// Keeps personal data out of git: a denylist built from the snapshot, scanned against staged additions.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@/lib/db";
import { cleanGitEnv, git } from "./git";

const REDACTED = "[redacted: contained personal data]";
const COLS: [string, string][] = [["users", "email"], ["users", "name"], ["linked_accounts", "account_email"], ["events", "title"], ["events", "description"], ["events", "location"], ["questions", "prompt"], ["plan_notes", "note"], ["event_triage", "reason"], ["onboarding_profile", "answers"], ["todos", "title"], ["goals", "title"], ["email_items", "subject"], ["email_items", "sender"], ["academic_periods", "title"], ["calendars", "name"], ["priorities", "name"], ["priorities", "notes"], ["memories", "content"], ["documents", "title"], ["goals", "notes"], ["email_items", "snippet"], ["assistant_messages", "content"]];

const jsonStrings = (raw: string): string[] => {
  const out: string[] = [];
  const walk = (v: unknown): void => { if (typeof v === "string") out.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
  try { walk(JSON.parse(raw)); } catch { out.push(raw); }
  return out;
};

// Words too common to be a leak on their own: a single-word title like "Sleep" would otherwise reject every prompt that says so.
const STOPWORDS = new Set(["sleep", "lunch", "dinner", "breakfast", "meal", "meals", "homework", "meeting", "meetings", "class", "classes", "work", "gym", "study", "exam", "test", "quiz", "call", "email", "emails", "event", "events", "task", "tasks", "project", "free", "break", "home", "shower", "workout", "exercise", "run", "walk", "read", "reading", "lecture", "lab", "review", "appointment", "chores", "errands", "travel", "commute", "personal", "school", "busy", "club", "party", "practice", "session", "office", "hours", "morning", "evening", "night", "today", "tomorrow", "weekly", "daily"]);
const WORD = /^[\p{L}\p{N}_'-]+$/u;
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Single words match whole-word ("pump" is not "pumpkin"); emails, addresses and multi-word terms match as strict substrings.
const termRe = (t: string) => new RegExp(WORD.test(t) ? `(?<![\\p{L}\\p{N}_])${esc(t)}(?![\\p{L}\\p{N}_])` : esc(t), "iu");
const found = (denylist: string[], res: RegExp[], text: string): string[] => {
  const l = text.toLowerCase();
  return denylist.filter((t, i) => l.includes(t) && res[i].test(text));
};
const termHash = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);

/** Replaces every denylisted term, whole words only, case-insensitively. */
export const redactText = (denylist: string[], text: string): string => denylist.reduce((s, term) => s.replace(new RegExp(termRe(term), "giu"), "[redacted]"), text);

export function buildDenylist(snapshot: string, o: { base?: { cwd: string; ref: string } } = {}): string[] {
  const db = openDb(join(snapshot, "planner.db"));
  const terms = new Set<string>();
  const add = (s: string) => {
    const t = s.trim().toLowerCase();
    if (t.length >= 3) terms.add(t);
    // "Lecture Notes 3" also bans "lecture notes": a numbered series must not leak through its stem (two words or more, to spare common words).
    const stem = t.replace(/\s+\d+$/, "");
    if (stem !== t && stem.includes(" ") && stem.length >= 3) terms.add(stem);
  };
  try {
    for (const [t, c] of COLS)
      for (const r of db.prepare(`SELECT ${c} AS v FROM ${t} WHERE ${c} IS NOT NULL`).all() as { v: string }[]) {
        if (c === "answers") { for (const v of jsonStrings(r.v)) add(v); continue; }
        add(r.v);
        if (r.v.includes("\n")) for (const l of r.v.split("\n")) add(l); // multi-line free text also leaks one line at a time
        if (c.includes("email")) add(r.v.split("@")[0]);
        if (c === "sender") { add(r.v.replace(/<.*>/, "")); for (const m of r.v.matchAll(/<([^>]*)>/g)) add(m[1]); }
      }
  } finally { db.close(); }
  const words = [...terms].filter((t) => WORD.test(t));
  const common = new Set(words.filter((t) => STOPWORDS.has(t)));
  // A single word that already occurs in the base tree cannot leak through a diff of it: drop it. Emails, addresses and multi-word titles stay strict.
  if (o.base && words.length) {
    const dir = mkdtempSync(join(tmpdir(), "lab-deny-"));
    try {
      writeFileSync(join(dir, "words"), words.join("\n"));
      const out = execFileSync("git", ["grep", "-I", "-h", "-o", "-i", "-w", "-F", "-f", join(dir, "words"), o.base.ref], { cwd: o.base.cwd, env: cleanGitEnv(), encoding: "utf8", maxBuffer: 1 << 29, stdio: ["ignore", "pipe", "ignore"] });
      for (const w of out.split("\n")) common.add(w.toLowerCase());
    } catch (e) {
      // Exit 1 = no word occurs in the tree. Any other failure: keep the full denylist (nothing filtered from base), the strict side.
      if ((e as { status?: number }).status !== 1) common.clear(), words.forEach((w) => STOPWORDS.has(w) && common.add(w));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // Only a time ("09:30") or a short number/year ("2026") with no letter is dropped; longer digit strings (phones, IDs) stay.
  return [...terms].filter((t) => !common.has(t) && (/\p{L}/u.test(t) || !(/^\d{1,2}[:.]\d{2}$/.test(t) || /^\d{1,4}$/.test(t))));
}

export function scrubDiff(lines: { file: string; line: string }[], denylist: string[]): { hits: { file: string; term: string }[] } {
  const hits: { file: string; term: string }[] = [];
  const res = denylist.map(termRe);
  for (const { file, line } of lines)
    for (const term of found(denylist, res, line)) if (!hits.some((h) => h.file === file && h.term === term)) hits.push({ file, term });
  return { hits };
}

// Scans added lines and every added path. Binary additions come back in `binary`. NUL-separated output, so odd path names are safe.
const staged = (cwd: string): { lines: { file: string; line: string }[]; binary: string[] } => {
  const lines: { file: string; line: string }[] = [], binary: string[] = [];
  for (const e of git(["diff", "--cached", "-z", "--numstat", "--no-renames", "--no-ext-diff"], { cwd }).split("\0").filter(Boolean)) {
    const [add, , ...rest] = e.split("\t"), file = rest.join("\t");
    if (add === "0") continue; // deletions and mode changes add nothing
    lines.push({ file, line: file });
    if (add === "-") { binary.push(file); continue; }
    // Only text after the first hunk header is content, so an added "++ x" line is never mistaken for a header.
    const patch = git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--no-renames", "--", file], { cwd });
    let inHunk = false;
    for (const l of patch.split("\n")) {
      if (l.startsWith("@@")) inHunk = true;
      else if (inHunk && l.startsWith("+")) lines.push({ file, line: l.slice(1) });
    }
  }
  return { lines, binary };
};

/** `hits` name the file and the sha256 prefix of the matched term, never the term. */
export function scrubStaged(worktree: string, denylist: string[]): { clean: boolean; redacted: string[]; rejectedCode: string[]; hits: { file: string; termHash: string }[] } {
  const redacted: string[] = [], rejectedCode: string[] = [];
  const res = denylist.map(termRe);
  const first = staged(worktree);
  const firstHits = scrubDiff(first.lines, denylist).hits;
  const nameHit = (f: string) => found(denylist, res, f).length > 0;
  const files = [...new Set([...firstHits.map((h) => h.file), ...first.binary])];
  for (const f of files) {
    if (f.startsWith("lab/history/") && !nameHit(f) && !first.binary.includes(f)) {
      const p = join(worktree, f);
      writeFileSync(p, readFileSync(p, "utf8").split("\n").map((l) => (found(denylist, res, l).length ? REDACTED : l)).join("\n"));
      git(["add", "--", f], { cwd: worktree });
      redacted.push(f);
    } else {
      try { git(["cat-file", "-e", `HEAD:${f}`], { cwd: worktree }); git(["checkout", "HEAD", "--", f], { cwd: worktree }); } catch { git(["rm", "-f", "--", f], { cwd: worktree }); }
      rejectedCode.push(f);
    }
  }
  const after = staged(worktree);
  const out = { clean: scrubDiff(after.lines, denylist).hits.length === 0 && after.binary.length === 0, redacted, rejectedCode };
  // Not enumerable, so callers comparing the plain result are unaffected; the loop logs it.
  return Object.defineProperty(out, "hits", { value: firstHits.map((h) => ({ file: h.file, termHash: termHash(h.term) })) }) as typeof out & { hits: { file: string; termHash: string }[] };
}
