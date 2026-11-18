import type { Db } from "@/lib/db";
import { createEmailTodos } from "@/lib/todos/email";
import { randomUUID } from "node:crypto";

type Src = { type?: string; linked_account_id?: string; calendar_id?: string };
type Ev = { id: string; title: string | null; start: string };

/** Tags to-dos with the task-block kind whose chosen feeds they came from; ics/calendar events become to-dos. No network. */
export function scanFeeds(db: Db, userId: string): void {
  const blocks = db.prepare("SELECT kind, sources FROM task_blocks WHERE user_id=? ORDER BY rowid").all(userId) as { kind: string; sources: string }[];
  const parsed = blocks.map((b) => {
    try { const s = JSON.parse(b.sources); return { kind: b.kind, sources: (Array.isArray(s) ? s : []).filter((x): x is Src => !!x && typeof x === "object") }; } catch { return { kind: b.kind, sources: [] as Src[] }; }
  });
  if (parsed.some((b) => b.sources.some((s) => s.type === "gmail"))) createEmailTodos(db, userId); // regex path, works offline
  const tag = db.prepare("UPDATE todos SET block_kind=? WHERE id=? AND user_id=? AND block_kind IS NULL");
  const today = new Date().toISOString().slice(0, 10); // shortcut: UTC day start, not user-local
  const live = `AND "end" >= ? AND COALESCE(json_valid(raw) AND json_extract(raw,'$.status')='cancelled', 0) = 0`;
  const ofAccount = (acc: string, source: string) => db.prepare(`SELECT id, title, start FROM events WHERE user_id=? AND source=? AND external_id LIKE ? ESCAPE '\\' ${source === "ics" ? live : "AND ? IS NOT NULL"}`) // canvas to-dos already exist: tag them whatever the date
    .all(userId, source, `${acc.replace(/[\\%_]/g, "\\$&")}:%`, today) as Ev[];
  const mk = db.prepare(`INSERT INTO todos(id,user_id,source,source_ref,title,due_at) VALUES(?,?,'agent',?,?,?) ON CONFLICT(user_id,source,source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET due_at=excluded.due_at WHERE done_at IS NULL`);
  const idOf = db.prepare("SELECT id FROM todos WHERE user_id=? AND source='agent' AND source_ref=?");
  const todoIds = (source: string, refs: string[]) => refs.length
    ? (db.prepare(`SELECT id FROM todos WHERE user_id=? AND source=? AND source_ref IN (${refs.map(() => "?").join(",")})`).all(userId, source, ...refs) as { id: string }[]).map((r) => r.id) : [];
  db.transaction(() => {
    db.prepare("UPDATE todos SET block_kind=NULL WHERE user_id=? AND block_kind IS NOT NULL AND (source IN ('email','canvas') OR source_ref LIKE 'event:%')").run(userId); // drop stale feed tags (not manual ones), retag below
    for (const { kind, sources } of parsed) for (const s of sources) {
      let ids: string[] = [];
      if (s.type === "gmail" && s.linked_account_id) {
        ids = (db.prepare(`SELECT t.id FROM todos t JOIN email_items e ON e.id = substr(t.source_ref, 1, instr(t.source_ref || '#', '#') - 1)
          WHERE t.user_id=? AND t.source='email' AND e.user_id=? AND e.linked_account_id=?`).all(userId, userId, s.linked_account_id) as { id: string }[]).map((r) => r.id);
      } else if (s.type === "canvas" && s.linked_account_id) {
        ids = todoIds("canvas", ofAccount(s.linked_account_id, "canvas").map((e) => e.id));
      } else {
        const evs = s.type === "ics" && s.linked_account_id ? ofAccount(s.linked_account_id, "ics")
          : s.type === "calendar" && s.calendar_id ? db.prepare(`SELECT id, title, start FROM events WHERE user_id=? AND calendar_id=? ${live}`).all(userId, s.calendar_id, today) as Ev[] : [];
        ids = evs.map((e) => { const ref = `event:${e.id}`; mk.run(randomUUID(), userId, ref, e.title || "Event", e.start); return (idOf.get(userId, ref) as { id: string }).id; });
      }
      for (const id of ids) tag.run(kind, id, userId);
    }
    // Undone event to-dos whose event is gone or cancelled must not keep being planned.
    db.prepare(`DELETE FROM todos WHERE user_id=? AND source='agent' AND done_at IS NULL AND source_ref LIKE 'event:%' AND NOT EXISTS (
      SELECT 1 FROM events e WHERE e.user_id=todos.user_id AND e.id=substr(todos.source_ref,7) AND COALESCE(json_valid(e.raw) AND json_extract(e.raw,'$.status')='cancelled', 0)=0)`).run(userId);
  })();
}
