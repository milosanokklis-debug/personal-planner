// SQLite helpers for the lab snapshot: read-only backup and strip-to-one-user.
import Database from "better-sqlite3";

export async function backupReadonly(src: string, dest: string): Promise<void> {
  const db = new Database(src, { readonly: true, fileMustExist: true });
  try {
    await db.backup(dest);
  } finally {
    db.close();
  }
}

const q = (id: string): string => `"${id.replace(/"/g, '""')}"`;
const SECRET_COL = /(_enc$|secret|token_hash|code_hash|^access_token|^refresh_token|password|sync_token)/i;
const WIPED = ["auth_sessions", "totp_credentials", "recovery_codes", "trusted_devices"];

/** Keep only the selected user's rows and blank every credential-like column. Messages never contain an email. */
export function stripToUser(dbPath: string, selector: string | undefined): { userId: string; log: string[] } {
  if (!selector) throw new Error("no user given: pass --user or set LAB_USER_EMAIL");
  const db = new Database(dbPath);
  try {
    const sel = selector.toLowerCase();
    const users = (db.prepare("SELECT id, email FROM users").all() as { id: string; email: string }[]).filter((u) => {
      const e = u.email.toLowerCase();
      return sel.includes("@") ? e === sel : e.split("@")[0] === sel;
    });
    if (users.length === 0) throw new Error("no user matches the selector");
    if (users.length > 1) throw new Error(`${users.length} users match; use the full email`);
    const keep = users[0].id;
    const log: string[] = [];

    db.pragma("secure_delete = ON");
    db.pragma("foreign_keys = OFF");
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
    const cols = (t: string) => db.prepare(`SELECT name, "notnull" AS nn FROM pragma_table_info(?)`).all(t) as { name: string; nn: number }[];
    const has = new Set(tables);

    for (const t of tables) {
      if (t.endsWith("_bak")) db.exec(`DROP TABLE ${q(t)}`);
    }
    for (const t of tables.filter((x) => !x.endsWith("_bak"))) {
      if (cols(t).some((c) => c.name === "user_id")) db.prepare(`DELETE FROM ${q(t)} WHERE user_id IS NOT ?`).run(keep);
    }
    db.prepare("DELETE FROM users WHERE id != ?").run(keep);
    for (const t of ["doc_extractions", "doc_items"]) {
      if (has.has(t) && has.has("documents")) db.exec(`DELETE FROM ${q(t)} WHERE document_id NOT IN (SELECT id FROM documents)`);
    }
    for (const t of WIPED) if (has.has(t)) db.exec(`DELETE FROM ${q(t)}`);

    for (const t of tables.filter((x) => !x.endsWith("_bak"))) {
      for (const c of cols(t)) {
        if (!SECRET_COL.test(c.name)) continue;
        db.exec(`UPDATE ${q(t)} SET ${q(c.name)} = ${c.nn ? "''" : "NULL"}`);
        log.push(`stripped ${t}.${c.name}`);
      }
      if (t !== "_migrations" && !cols(t).some((c) => c.name === "user_id")) log.push(`kept ${t} (no user_id column)`);
    }

    db.pragma("journal_mode = DELETE");
    db.exec("VACUUM");
    return { userId: keep, log };
  } finally {
    db.close();
  }
}
