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
const SECRET_COL = /(_enc$|enc$|secret|token|password|passwd|api_?key|_key$|credential|cookie|webhook|signature|code_hash)/i;
const BENIGN = new Set(["content_hash", "item_hash", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "key"]);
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
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(t);

    const virt = db.prepare("SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL%'").get() as { name: string } | undefined;
    if (virt) throw new Error(`snapshot: refusing, virtual table ${virt.name} may hold other users' data`);

    db.pragma("secure_delete = ON");
    db.pragma("foreign_keys = OFF");
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").all() as { name: string }[]).map((t) => t.name);
    for (const t of tables) {
      if (t.endsWith("_bak")) db.exec(`DROP TABLE ${q(t)}`);
    }
    const live = tables.filter((x) => !x.endsWith("_bak"));
    const colsOf = new Map(live.map((t) => [t, db.prepare(`SELECT name, "notnull" AS nn, pk FROM pragma_table_info(?)`).all(t) as { name: string; nn: number; pk: number }[]]));
    const hasUser = (t: string) => colsOf.get(t)!.some((c) => c.name === "user_id");

    for (const t of live) if (hasUser(t)) db.prepare(`DELETE FROM ${q(t)} WHERE user_id IS NOT ?`).run(keep);
    db.prepare("DELETE FROM users WHERE id != ?").run(keep);

    // shortcut: single-column FKs only (seq 0), parent key via `to` or the parent's first pk column
    const fks = new Map(live.filter((t) => !hasUser(t)).map((t) => [t, db.prepare(`SELECT "table" AS parent, "from" AS child, "to" AS key FROM pragma_foreign_key_list(?) WHERE seq = 0`).all(t) as { parent: string; child: string; key: string | null }[]]));
    for (let pass = 0; pass < 5; pass++) {
      let changed = 0;
      for (const [t, list] of fks) {
        for (const fk of list) {
          const pk = fk.key ?? colsOf.get(fk.parent)?.find((c) => c.pk === 1)?.name;
          if (!pk || !colsOf.has(fk.parent)) continue;
          changed += db.prepare(`DELETE FROM ${q(t)} WHERE ${q(fk.child)} IS NOT NULL AND ${q(fk.child)} NOT IN (SELECT ${q(pk)} FROM ${q(fk.parent)})`).run().changes;
        }
      }
      if (!changed) break;
    }
    for (const t of WIPED) if (has(t)) db.exec(`DELETE FROM ${q(t)}`);

    // linked_accounts: feed URLs live in ciphertext meta/external_id; keep only meta.host
    if (has("linked_accounts")) {
      const rows = db.prepare("SELECT id, meta FROM linked_accounts").all() as { id: string; meta: string | null }[];
      const upd = db.prepare("UPDATE linked_accounts SET meta = ? WHERE id = ?");
      for (const r of rows) {
        let host: unknown;
        try { host = (JSON.parse(r.meta ?? "{}") as { host?: unknown })?.host; } catch { /* unparsable meta is dropped */ }
        upd.run(host === undefined ? "{}" : JSON.stringify({ host }), r.id);
      }
      db.exec(`UPDATE linked_accounts SET external_id = 'lab-' || id WHERE provider IN ('ics','canvas')`);
      log.push("stripped linked_accounts.meta (kept host only)", "replaced linked_accounts.external_id for ics/canvas");
    }

    const uniq = db.prepare(`SELECT DISTINCT ii.name FROM pragma_index_list(?) il, pragma_index_info(il.name) ii WHERE il."unique" = 1`).pluck();
    for (const t of live) {
      const unique = new Set(uniq.all(t) as string[]);
      for (const c of colsOf.get(t)!) {
        if (!SECRET_COL.test(c.name) || BENIGN.has(c.name.toLowerCase())) continue;
        const v = !c.nn ? "NULL" : unique.has(c.name) || c.pk ? "'lab-' || rowid" : "''";
        db.exec(`UPDATE ${q(t)} SET ${q(c.name)} = ${v}`);
        log.push(`stripped ${t}.${c.name}`);
      }
      if (t !== "_migrations" && !hasUser(t) && !fks.get(t)?.length && (db.prepare(`SELECT 1 FROM ${q(t)} LIMIT 1`).get() !== undefined)) log.push(`kept ${t} (no user_id column)`);
    }

    db.pragma("journal_mode = DELETE");
    db.exec("VACUUM");
    return { userId: keep, log };
  } finally {
    db.close();
  }
}
