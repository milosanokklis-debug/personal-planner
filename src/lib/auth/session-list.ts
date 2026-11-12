import { getDb } from "@/lib/db";

export type SessionListRow = { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string | null; current: boolean };

/** Live sessions for a user, newest first. Shared by GET /api/auth/sessions and Settings > Security. */
export function listUserSessions(userId: string, currentId: string | null): SessionListRow[] {
  const rows = getDb()
    .prepare("SELECT id,user_agent,created_at,last_seen_at FROM auth_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC, id")
    .all(userId, new Date().toISOString()) as { id: string; user_agent: string | null; created_at: string; last_seen_at: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    userAgent: r.user_agent,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    current: r.id === currentId,
  }));
}
