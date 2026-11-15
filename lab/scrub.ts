// Keeps personal data out of git: a denylist built from the snapshot, scanned against staged additions.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDb } from "@/lib/db";
import { git } from "./git";

const REDACTED = "[redacted: contained personal data]";
const COLS: [string, string][] = [["users", "email"], ["users", "name"], ["linked_accounts", "account_email"], ["events", "title"], ["todos", "title"], ["goals", "title"], ["email_items", "subject"], ["email_items", "sender"]];

export function buildDenylist(snapshot: string): string[] {
  const db = openDb(join(snapshot, "planner.db"));
  const terms = new Set<string>();
  const add = (s: string) => {
    const t = s.trim().toLowerCase();
    if (t.length >= 4) terms.add(t);
    // "Lecture Notes 3" also bans "lecture notes": a numbered series must not leak through its stem (two words or more, to spare common words).
    const stem = t.replace(/\s+\d+$/, "");
    if (stem !== t && stem.includes(" ") && stem.length >= 4) terms.add(stem);
  };
  try {
    for (const [t, c] of COLS)
      for (const r of db.prepare(`SELECT ${c} AS v FROM ${t} WHERE ${c} IS NOT NULL`).all() as { v: string }[]) {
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

const addedLines = (cwd: string): { file: string; line: string }[] => {
  const out: { file: string; line: string }[] = [];
  let file = "";
  for (const l of git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff"], { cwd }).split("\n")) {
    if (l.startsWith("+++ ")) file = l.startsWith("+++ b/") ? l.slice(6) : "";
    else if (file && l.startsWith("+")) out.push({ file, line: l.slice(1) });
  }
  return out;
};

export function scrubStaged(worktree: string, denylist: string[]): { clean: boolean; redacted: string[]; rejectedCode: string[] } {
  const redacted: string[] = [], rejectedCode: string[] = [];
  const files = [...new Set(scrubDiff(addedLines(worktree), denylist).hits.map((h) => h.file))];
  for (const f of files) {
    if (f.startsWith("lab/history/")) {
      const p = join(worktree, f);
      writeFileSync(p, readFileSync(p, "utf8").split("\n").map((l) => (denylist.some((t) => l.toLowerCase().includes(t)) ? REDACTED : l)).join("\n"));
      git(["add", "--", f], { cwd: worktree });
      redacted.push(f);
    } else {
      try { git(["cat-file", "-e", `HEAD:${f}`], { cwd: worktree }); git(["checkout", "HEAD", "--", f], { cwd: worktree }); } catch { git(["rm", "-f", "--", f], { cwd: worktree }); }
      rejectedCode.push(f);
    }
  }
  return { clean: scrubDiff(addedLines(worktree), denylist).hits.length === 0, redacted, rejectedCode };
}
