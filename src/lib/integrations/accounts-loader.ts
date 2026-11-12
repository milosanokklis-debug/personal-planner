import type { Database } from "better-sqlite3";
import { plannerHostAccountId } from "@/lib/integrations/google/planner-calendar";

type Row = {
  id: string; provider: string; account_email: string | null; meta: string | null;
  status: string; last_sync_at: string | null; last_error: string | null;
};

function parseObj(s: string | null): Record<string, unknown> {
  try {
    const m = JSON.parse(s ?? "{}");
    return m && typeof m === "object" ? (m as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Host only: never a path, query or credentials. */
function maskHost(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    return new URL(v.includes("://") ? v : `https://${v}`).host;
  } catch {
    return null;
  }
}

/**
 * Accounts and academic periods for one user; shared by GET /api/integrations/accounts
 * and the accounts page. Selects no token, URL or *_enc column, and no meta beyond the masked host.
 * Do not add such columns or fields here.
 */
export function loadAccounts(db: Database, userId: string) {
  const rows = db
    .prepare(
      "SELECT id,provider,account_email,meta,status,last_sync_at,last_error FROM linked_accounts WHERE user_id=? ORDER BY created_at, id",
    )
    .all(userId) as Row[];
  const cals = db
    .prepare("SELECT id,linked_account_id,name,color,included FROM calendars WHERE user_id=? ORDER BY name, id")
    .all(userId) as { id: string; linked_account_id: string; name: string; color: string | null; included: number }[];
  const host = plannerHostAccountId(db, userId);

  const accounts = rows.map((r) => {
    const m = parseObj(r.meta);
    const kind = r.provider === "ics" && m.kind === "academic" ? "academic" : r.provider;
    const label =
      kind === "google" ? (r.account_email ?? "Google")
      : kind === "canvas" ? "Canvas"
      : kind === "academic" ? "Academic calendar"
      : typeof m.label === "string" && m.label ? m.label : "Calendar feed";
    return {
      id: r.id,
      provider: r.provider,
      kind,
      label,
      host: maskHost(m.host),
      status: r.status,
      last_sync_at: r.last_sync_at,
      last_error: r.last_error,
      plannerHost: r.id === host,
      calendars: cals
        .filter((c) => c.linked_account_id === r.id)
        .map((c) => ({ id: c.id, name: c.name, color: c.color, included: c.included === 1 })),
    };
  });
  const academicPeriods = (
    db
      .prepare(`SELECT id,kind,title,"start","end" FROM academic_periods WHERE user_id=? ORDER BY "start", id`)
      .all(userId) as { id: string; kind: string; title: string; start: string; end: string }[]
  ).map((p) => ({ id: p.id, kind: p.kind, title: p.title, start: p.start, end: p.end }));
  return { accounts, academicPeriods };
}
