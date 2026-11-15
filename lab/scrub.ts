// Keeps personal data out of git: a denylist built from the snapshot, scanned against staged additions.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDb } from "@/lib/db";
import { git } from "./git";

const REDACTED = "[redacted: contained personal data]";
const COLS: [string, string][] = [["users", "email"], ["users", "name"], ["linked_accounts", "account_email"], ["events", "title"], ["events", "description"], ["events", "location"], ["questions", "prompt"], ["plan_notes", "note"], ["event_triage", "reason"], ["onboarding_profile", "answers"], ["todos", "title"], ["goals", "title"], ["email_items", "subject"], ["email_items", "sender"]];

const jsonStrings = (raw: string): string[] => {
  const out: string[] = [];
  const walk = (v: unknown): void => { if (typeof v === "string") out.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
  try { walk(JSON.parse(raw)); } catch { out.push(raw); }
  return out;
};

/** Replaces every denylisted term, case-insensitively. */
export const redactText = (denylist: string[], text: string): string =>
  denylist.reduce((s, term) => s.replace(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[redacted]"), text);

export function buildDenylist(snapshot: string): string[] {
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
        if (c.includes("email")) add(r.v.split("@")[0]);
        if (c === "sender") { add(r.v.replace(/<.*>/, "")); for (const m of r.v.matchAll(/<([^>]*)>/g)) add(m[1]); }
      }
  } finally { db.close(); }
  return [...terms];
}

export function scrubDiff(lines: { file: string; line: string }[], denylist: string[]): { hits: { file: string; term: string }[] } {
  const hits: { file: string; term: string }[] = [];
  for (const { file, line } of lines) {
    const l = line.toLowerCase();
    for (const term of denylist) if (l.includes(term) && !hits.some((h) => h.file === file && h.term === term)) hits.push({ file, term });
  }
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

export function scrubStaged(worktree: string, denylist: string[]): { clean: boolean; redacted: string[]; rejectedCode: string[] } {
  const redacted: string[] = [], rejectedCode: string[] = [];
  const first = staged(worktree);
  const nameHit = (f: string) => denylist.some((t) => f.toLowerCase().includes(t));
  const files = [...new Set([...scrubDiff(first.lines, denylist).hits.map((h) => h.file), ...first.binary])];
  for (const f of files) {
    if (f.startsWith("lab/history/") && !nameHit(f) && !first.binary.includes(f)) {
      const p = join(worktree, f);
      writeFileSync(p, readFileSync(p, "utf8").split("\n").map((l) => (denylist.some((t) => l.toLowerCase().includes(t)) ? REDACTED : l)).join("\n"));
      git(["add", "--", f], { cwd: worktree });
      redacted.push(f);
    } else {
      try { git(["cat-file", "-e", `HEAD:${f}`], { cwd: worktree }); git(["checkout", "HEAD", "--", f], { cwd: worktree }); } catch { git(["rm", "-f", "--", f], { cwd: worktree }); }
      rejectedCode.push(f);
    }
  }
  const after = staged(worktree);
  return { clean: scrubDiff(after.lines, denylist).hits.length === 0 && after.binary.length === 0, redacted, rejectedCode };
}
