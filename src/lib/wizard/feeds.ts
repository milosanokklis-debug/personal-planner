import type { Db } from "@/lib/db";
import { createEmailTodos } from "@/lib/todos/email";
import { upsertSourceTodo } from "@/lib/todos/store";

type Src = { type?: string; linked_account_id?: string; calendar_id?: string };
type Ev = { id: string; title: string | null; start: string };

/** Tags to-dos with the task-block kind whose chosen feeds they came from; ics/calendar events become to-dos. No network. */
export function scanFeeds(db: Db, userId: string): void {
  const blocks = db.prepare("SELECT kind, sources FROM task_blocks WHERE user_id=? ORDER BY rowid").all(userId) as { kind: string; sources: string }[];
  const parsed = blocks.map((b) => {
    try { const s = JSON.parse(b.sources); return { kind: b.kind, sources: (Array.isArray(s) ? s : []).filter((x): x is Src => !!x && typeof x === "object") }; } catch { return { kind: b.kind, sources: [] as Src[] }; }
  });
  if (parsed.some((b) => b.sources.some((s) => s.type === "gmail"))) createEmailTodos(db, userId); // regex path, works offline
  const tag = db.prepare("UPDATE todos SET block_kind=? WHERE id=? AND user_id=? AND block_kind IS NOT ?");
  const ofAccount = (acc: string, source: string) => db.prepare("SELECT id, title, start FROM events WHERE user_id=? AND source=? AND external_id LIKE ? ESCAPE '\\'")
    .all(userId, source, `${acc.replace(/[\\%_]/g, "\\$&")}:%`) as Ev[];
  const todoIds = (source: string, refs: string[]) => refs.length
    ? (db.prepare(`SELECT id FROM todos WHERE user_id=? AND source=? AND source_ref IN (${refs.map(() => "?").join(",")})`).all(userId, source, ...refs) as { id: string }[]).map((r) => r.id) : [];
  db.transaction(() => {
    for (const { kind, sources } of parsed) for (const s of sources) {
      let ids: string[] = [];
      if (s.type === "gmail" && s.linked_account_id) {
        const em = (db.prepare("SELECT id FROM email_items WHERE user_id=? AND linked_account_id=?").all(userId, s.linked_account_id) as { id: string }[]).map((r) => r.id);
        const refs = new Set(em);
        ids = (db.prepare("SELECT id, source_ref FROM todos WHERE user_id=? AND source='email'").all(userId) as { id: string; source_ref: string | null }[])
          .filter((t) => t.source_ref && refs.has(t.source_ref.split("#")[0])).map((t) => t.id);
      } else if (s.type === "canvas" && s.linked_account_id) {
        ids = todoIds("canvas", ofAccount(s.linked_account_id, "canvas").map((e) => e.id));
      } else {
        const evs = s.type === "ics" && s.linked_account_id ? ofAccount(s.linked_account_id, "ics")
          : s.type === "calendar" && s.calendar_id ? db.prepare("SELECT id, title, start FROM events WHERE user_id=? AND calendar_id=?").all(userId, s.calendar_id) as Ev[] : [];
        ids = evs.map((e) => upsertSourceTodo(db, userId, { source: "agent", sourceRef: `event:${e.id}`, title: e.title || "Event", dueAt: e.start }));
      }
      for (const id of ids) tag.run(kind, id, userId, kind);
    }
  })();
}
